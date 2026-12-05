import json
import re
import unicodedata
from typing import Any, Dict, List, Optional, Tuple

from backend.database import db_session


def normalize_barcode(raw: str) -> str:
    """Normaliza el código de barras para evitar duplicados por espacios o minúsculas."""
    if not raw:
        return ""
    cleaned = re.sub(r"\s+", "", str(raw).strip())
    return cleaned.upper()


def normalize_name(raw: str) -> str:
    """Normaliza nombres quitando acentos, signos y espacios repetidos."""
    if not raw:
        return ""
    text = str(raw).strip().lower()
    text = unicodedata.normalize("NFD", text)
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def _row_to_product(row) -> Dict[str, Any]:
    d = dict(row)
    try:
        d["extra"] = json.loads(d.pop("extra_json", "{}") or "{}")
    except json.JSONDecodeError:
        d["extra"] = {}
    return d


BASE_SELECT = """
SELECT
    p.*,
    r.code AS rack_code,
    r.name AS rack_name,
    r.aisle AS rack_aisle,
    r.x AS rack_x,
    r.y AS rack_y,
    c.code AS commercial_code,
    c.name AS commercial_name,
    c.color AS commercial_color
FROM products p
LEFT JOIN racks r ON p.rack_id = r.id
LEFT JOIN commercials c ON p.commercial_id = c.id
"""


def get_product_by_barcode(raw_barcode: str) -> Optional[Dict[str, Any]]:
    barcode = normalize_barcode(raw_barcode)
    if not barcode:
        return None
    with db_session() as conn:
        row = conn.execute(
            f"{BASE_SELECT} WHERE p.barcode = ?",
            (barcode,),
        ).fetchone()
        return _row_to_product(row) if row else None


def find_similar_names(raw_name: str, exclude_id: Optional[int] = None) -> List[Dict[str, Any]]:
    norm = normalize_name(raw_name)
    if not norm or len(norm) < 3:
        return []
    with db_session() as conn:
        if exclude_id is not None:
            rows = conn.execute(
                f"{BASE_SELECT} WHERE p.name_normalized = ? AND p.id != ? LIMIT 5",
                (norm, exclude_id),
            ).fetchall()
        else:
            rows = conn.execute(
                f"{BASE_SELECT} WHERE p.name_normalized = ? LIMIT 5",
                (norm,),
            ).fetchall()
        return [_row_to_product(r) for r in rows]


def list_products(
    search: str = "",
    rack_id: Optional[int] = None,
    only_unassigned: bool = False,
    commercial_id: Optional[int] = None,
) -> List[Dict[str, Any]]:
    clauses = []
    params: List[Any] = []

    if search:
        s_like = f"%{search.strip()}%"
        s_norm = f"%{normalize_name(search)}%"
        clauses.append("(p.barcode LIKE ? OR p.sku LIKE ? OR p.name LIKE ? OR p.name_normalized LIKE ? OR p.category LIKE ?)")
        params.extend([s_like, s_like, s_like, s_norm, s_like])

    if rack_id is not None:
        clauses.append("p.rack_id = ?")
        params.append(rack_id)
    elif only_unassigned:
        clauses.append("p.rack_id IS NULL")

    if commercial_id is not None:
        clauses.append("p.commercial_id = ?")
        params.append(commercial_id)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_session() as conn:
        rows = conn.execute(
            f"{BASE_SELECT} {where_sql} ORDER BY p.updated_at DESC, p.id DESC",
            params,
        ).fetchall()
        return [_row_to_product(r) for r in rows]


def create_product(data: Dict[str, Any]) -> Tuple[Dict[str, Any], int]:
    """Crea un producto aplicando reglas estrictas anti-duplicidad."""
    barcode = normalize_barcode(data.get("barcode", ""))
    name = str(data.get("name", "")).strip()
    if not barcode:
        return {"error": "El código de barras es obligatorio."}, 400
    if not name:
        return {"error": "El nombre del producto es obligatorio."}, 400

    # Regla 1: Bloqueo estricto de código de barras duplicado
    existing = get_product_by_barcode(barcode)
    if existing:
        return {
            "error": "Producto duplicado: este código de barras ya existe en el inventario.",
            "duplicate_type": "barcode",
            "existing_product": existing,
        }, 409

    # Regla 2: Advertencia por nombre idéntico normalizado (se puede confirmar si es otra presentación)
    force_similar = bool(data.get("confirm_similar_name", False))
    similar = find_similar_names(name)
    if similar and not force_similar:
        return {
            "error": "Existe un producto con un nombre igual o muy similar. Verifica que no sea duplicado.",
            "duplicate_type": "similar_name",
            "similar_products": similar,
        }, 409

    sku = str(data.get("sku", "")).strip()
    category = str(data.get("category", "")).strip()
    stock = int(data.get("stock", 0) or 0)
    rack_id = data.get("rack_id") or None
    if rack_id == "":
        rack_id = None
    rack_level = int(data.get("rack_level", 1) or 1)
    rack_slot = int(data.get("rack_slot", 1) or 1)
    rack_module = int(data.get("rack_module", 1) or 1)
    commercial_id = data.get("commercial_id") or None
    if commercial_id == "":
        commercial_id = None
    extra = data.get("extra") if isinstance(data.get("extra"), dict) else {}

    with db_session() as conn:
        # Si no se indicó comercial pero el rack pertenece a un comercial, heredarlo
        if commercial_id is None and rack_id is not None:
            r_row = conn.execute("SELECT commercial_id FROM racks WHERE id = ?", (rack_id,)).fetchone()
            if r_row and r_row["commercial_id"]:
                commercial_id = r_row["commercial_id"]

        cur = conn.execute(
            """
            INSERT INTO products (
                barcode, sku, name, name_normalized, category,
                stock, rack_id, rack_module, rack_level, rack_slot, commercial_id, extra_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                barcode,
                sku,
                name,
                normalize_name(name),
                category,
                stock,
                rack_id,
                rack_module,
                rack_level,
                rack_slot,
                commercial_id,
                json.dumps(extra, ensure_ascii=False),
            ),
        )
        new_id = cur.lastrowid
        row = conn.execute(f"{BASE_SELECT} WHERE p.id = ?", (new_id,)).fetchone()
        return {"product": _row_to_product(row)}, 201


def update_product(product_id: int, data: Dict[str, Any]) -> Tuple[Dict[str, Any], int]:
    with db_session() as conn:
        current = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        if not current:
            return {"error": "Producto no encontrado."}, 404

        barcode = normalize_barcode(data.get("barcode", current["barcode"]))
        if not barcode:
            return {"error": "El código de barras no puede quedar vacío."}, 400

        # Verificar que el nuevo código de barras no choque con otro producto
        collision = conn.execute(
            "SELECT id FROM products WHERE barcode = ? AND id != ?",
            (barcode, product_id),
        ).fetchone()
        if collision:
            return {"error": "Ya existe otro producto con ese código de barras."}, 409

        name = str(data.get("name", current["name"])).strip()
        sku = str(data.get("sku", current["sku"])).strip()
        category = str(data.get("category", current["category"])).strip()
        stock = int(data.get("stock", current["stock"]) if data.get("stock") is not None else current["stock"])

        rack_id = current["rack_id"]
        if "rack_id" in data:
            rack_id = data["rack_id"] if data["rack_id"] not in ("", None) else None

        rack_module = int(data.get("rack_module", current["rack_module"]) or 1)
        rack_level = int(data.get("rack_level", current["rack_level"]) or 1)
        rack_slot = int(data.get("rack_slot", current["rack_slot"]) or 1)

        commercial_id = current["commercial_id"]
        if "commercial_id" in data:
            commercial_id = data["commercial_id"] if data["commercial_id"] not in ("", None) else None

        extra_json = current["extra_json"]
        if "extra" in data and isinstance(data["extra"], dict):
            extra_json = json.dumps(data["extra"], ensure_ascii=False)

        conn.execute(
            """
            UPDATE products
            SET barcode = ?, sku = ?, name = ?, name_normalized = ?, category = ?,
                stock = ?, rack_id = ?, rack_module = ?, rack_level = ?, rack_slot = ?, commercial_id = ?,
                extra_json = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (
                barcode,
                sku,
                name,
                normalize_name(name),
                category,
                stock,
                rack_id,
                rack_module,
                rack_level,
                rack_slot,
                commercial_id,
                extra_json,
                product_id,
            ),
        )
        row = conn.execute(f"{BASE_SELECT} WHERE p.id = ?", (product_id,)).fetchone()
        return {"product": _row_to_product(row)}, 200


def adjust_stock(
    product_id: int,
    delta: int,
    rack_id: Any = "__KEEP__",
    rack_level: Optional[int] = None,
    rack_slot: Optional[int] = None,
) -> Tuple[Dict[str, Any], int]:
    """Suma o resta stock a un producto existente (flujo anti-duplicidad al re-escanear)."""
    with db_session() as conn:
        current = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        if not current:
            return {"error": "Producto no encontrado."}, 404

        new_stock = max(0, int(current["stock"]) + int(delta))
        new_rack_id = current["rack_id"] if rack_id == "__KEEP__" else (rack_id or None)
        new_level = current["rack_level"] if rack_level is None else int(rack_level)
        new_slot = current["rack_slot"] if rack_slot is None else int(rack_slot)

        conn.execute(
            """
            UPDATE products
            SET stock = ?, rack_id = ?, rack_level = ?, rack_slot = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (new_stock, new_rack_id, new_level, new_slot, product_id),
        )
        row = conn.execute(f"{BASE_SELECT} WHERE p.id = ?", (product_id,)).fetchone()
        return {"product": _row_to_product(row)}, 200


def delete_product(product_id: int) -> Tuple[Dict[str, Any], int]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM products WHERE id = ?", (product_id,))
        if cur.rowcount == 0:
            return {"error": "Producto no encontrado."}, 404
        return {"deleted": True, "id": product_id}, 200
