import csv
import io
import json
import re
from typing import Any, Dict, List, Tuple

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

from backend.services.inventory import normalize_barcode


def _clean_header(val: Any, idx: int) -> str:
    text = str(val).strip() if val is not None else ""
    return text if text else f"Columna_{idx + 1}"


def _suggest_mapping(headers: List[str]) -> Dict[str, str]:
    """Sugiere automáticamente qué columna corresponde a Ruta, Código, Nombre, Cantidad y Comercial."""
    mapping = {"route_col": "", "barcode_col": "", "name_col": "", "qty_col": "", "commercial_col": ""}

    def match_any(h: str, keywords: List[str]) -> bool:
        low = h.lower()
        return any(k in low for k in keywords)

    for h in headers:
        if not mapping["commercial_col"] and match_any(h, ["comercial", "vendedor", "asesor", "ejecutivo", "sector"]):
            mapping["commercial_col"] = h
        elif not mapping["route_col"] and match_any(h, ["ruta", "route", "pedido", "orden", "despacho", "zona"]):
            mapping["route_col"] = h
        elif not mapping["barcode_col"] and match_any(h, ["codigo", "código", "barcode", "ean", "sku", "ref", "barras"]):
            mapping["barcode_col"] = h
        elif not mapping["name_col"] and match_any(h, ["producto", "nombre", "descripcion", "descripción", "item", "articulo", "artículo"]):
            mapping["name_col"] = h
        elif not mapping["qty_col"] and match_any(h, ["cant", "qty", "unidades", "piezas", "cantidad"]):
            mapping["qty_col"] = h

    return mapping


def read_tabular_file(file_bytes: bytes, filename: str) -> Tuple[List[str], List[Dict[str, Any]]]:
    """Lee un archivo .xlsx o .csv y devuelve (headers, rows_as_dicts)."""
    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""

    if ext == "csv":
        text = file_bytes.decode("utf-8-sig", errors="replace")
        sample = text[:2048]
        try:
            dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
        except csv.Error:
            dialect = csv.excel
        reader = list(csv.reader(io.StringIO(text), dialect))
        if not reader:
            return [], []
        headers = [_clean_header(h, i) for i, h in enumerate(reader[0])]
        rows = []
        for raw_row in reader[1:]:
            if not any(str(c).strip() for c in raw_row):
                continue
            row_dict = {}
            for i, h in enumerate(headers):
                row_dict[h] = raw_row[i].strip() if i < len(raw_row) else ""
            rows.append(row_dict)
        return headers, rows

    if ext in ("xlsx", "xlsm"):
        wb = load_workbook(io.BytesIO(file_bytes), read_only=True, data_only=True)
        ws = wb.active
        all_rows = list(ws.iter_rows(values_only=True))
        wb.close()
        if not all_rows:
            return [], []
        headers = [_clean_header(h, i) for i, h in enumerate(all_rows[0])]
        rows = []
        for raw_row in all_rows[1:]:
            if not any(c is not None and str(c).strip() != "" for c in raw_row):
                continue
            row_dict = {}
            for i, h in enumerate(headers):
                val = raw_row[i] if i < len(raw_row) else ""
                row_dict[h] = "" if val is None else str(val).strip()
            rows.append(row_dict)
        return headers, rows

    raise ValueError("Formato no soportado. Sube un archivo .xlsx o .csv")


def inspect_excel(file_bytes: bytes, filename: str) -> Dict[str, Any]:
    headers, rows = read_tabular_file(file_bytes, filename)
    return {
        "filename": filename,
        "headers": headers,
        "total_rows": len(rows),
        "preview_rows": rows[:8],
        "suggested_mapping": _suggest_mapping(headers),
    }


def parse_number(raw: Any, default: float = 1.0) -> float:
    if raw is None or raw == "":
        return default
    cleaned = re.sub(r"[^0-9.,-]", "", str(raw)).replace(",", ".")
    try:
        return float(cleaned)
    except ValueError:
        return default


def group_rows_by_route(
    rows: List[Dict[str, Any]],
    mapping: Dict[str, str],
) -> Dict[str, List[Dict[str, Any]]]:
    """Agrupa las filas del Excel por ruta conservando todas las columnas originales en extra."""
    route_col = mapping.get("route_col", "")
    barcode_col = mapping.get("barcode_col", "")
    name_col = mapping.get("name_col", "")
    qty_col = mapping.get("qty_col", "")
    commercial_col = mapping.get("commercial_col", "")

    grouped: Dict[str, List[Dict[str, Any]]] = {}
    for idx, row in enumerate(rows, start=1):
        route_name = str(row.get(route_col, "")).strip() if route_col else "Ruta General"
        if not route_name:
            route_name = "Ruta General"

        raw_barcode = str(row.get(barcode_col, "")).strip() if barcode_col else ""
        barcode = normalize_barcode(raw_barcode)
        product_name = str(row.get(name_col, "")).strip() if name_col else ""
        quantity = parse_number(row.get(qty_col), 1.0) if qty_col else 1.0
        commercial_name = str(row.get(commercial_col, "")).strip() if commercial_col else ""

        if not barcode and not product_name:
            continue

        grouped.setdefault(route_name, []).append(
            {
                "original_order": idx,
                "barcode": barcode,
                "product_name": product_name,
                "quantity": quantity,
                "commercial_name": commercial_name,
                "extra": row,
            }
        )
    return grouped


def generate_sample_excel_bytes() -> bytes:
    """Genera un Excel de ejemplo con 2 rutas sectorizadas por comercial."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Rutas_Picking"

    headers = ["Ruta", "Comercial", "Codigo_Barras", "Producto", "Cantidad", "Cliente", "Observacion"]
    ws.append(headers)

    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)
    for cell in ws[1]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center")

    sample_rows = [
        # Ruta Norte intencionalmente desordenada (salta entre C3, A1, B3, C1, A2)
        ["Ruta Norte", "Carlos Ruiz (Norte)", "7701001000035", "Batería Litio 48V 100Ah", 2, "SolarTech SAS", "Frágil"],
        ["Ruta Norte", "Carlos Ruiz (Norte)", "7701001000011", "Inversor Solar 3kW", 1, "SolarTech SAS", ""],
        ["Ruta Norte", "Carlos Ruiz (Norte)", "7701001000080", "Protector Sobretensión DPS 1000V", 4, "Energía Verde", ""],
        ["Ruta Norte", "Carlos Ruiz (Norte)", "7701001000042", "Panel Solar 550W Mono", 6, "SolarTech SAS", "Estiba"],
        ["Ruta Norte", "Carlos Ruiz (Norte)", "7701001000059", "Conector MC4 Par IP67", 10, "Energía Verde", ""],
        ["Ruta Norte", "Carlos Ruiz (Norte)", "7701001000066", "Cable Solar 6mm Rojo (Rollo)", 2, "Energía Verde", ""],
        # Ruta Sur
        ["Ruta Sur", "Andrés Pérez (Sur)", "7701001000028", "Inversor Híbrido 5kW", 1, "ElectroSur", "Urgente"],
        ["Ruta Sur", "Andrés Pérez (Sur)", "7701001000073", "Breaker DC 2P 63A", 5, "ElectroSur", ""],
        ["Ruta Sur", "Andrés Pérez (Sur)", "7701001000042", "Panel Solar 550W Mono", 4, "ElectroSur", ""],
        ["Ruta Sur", "Andrés Pérez (Sur)", "7701001000011", "Inversor Solar 3kW", 2, "EcoHogar", ""],
    ]
    for r in sample_rows:
        ws.append(r)

    for col in ws.columns:
        max_len = max(len(str(c.value or "")) for c in col)
        ws.column_dimensions[col[0].column_letter].width = min(max_len + 4, 38)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def export_optimized_route_excel_bytes(route: Dict[str, Any], items: List[Dict[str, Any]]) -> bytes:
    """Exporta una ruta de picking ya optimizada a Excel con ubicación exacta de rack y columnas originales."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Picking_Optimizado"

    # Detectar todas las columnas extra presentes
    extra_keys: List[str] = []
    for it in items:
        extra = it.get("extra") or {}
        for k in extra.keys():
            if k not in extra_keys:
                extra_keys.append(k)

    base_headers = [
        "Paso_Picking",
        "Ruta",
        "Pasillo",
        "Rack",
        "Nivel",
        "Posicion",
        "Codigo_Barras",
        "Producto",
        "Cantidad",
        "Estado",
    ]
    headers = base_headers + [k for k in extra_keys if k not in base_headers]
    ws.append(headers)

    header_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)
    for cell in ws[1]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center")

    for it in items:
        extra = it.get("extra") or {}
        row = [
            it.get("optimized_order"),
            route.get("route_name"),
            it.get("rack_aisle") or "SIN UBICAR",
            it.get("rack_code") or "SIN RACK",
            it.get("rack_level") if it.get("rack_code") else "-",
            it.get("rack_slot") if it.get("rack_code") else "-",
            it.get("barcode"),
            it.get("catalog_name") or it.get("product_name"),
            it.get("quantity"),
            it.get("status"),
        ]
        for k in extra_keys:
            if k not in base_headers:
                row.append(extra.get(k, ""))
        ws.append(row)

    for col in ws.columns:
        max_len = max(len(str(c.value or "")) for c in col)
        ws.column_dimensions[col[0].column_letter].width = min(max_len + 4, 38)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
