import json
import re
import urllib.error
import urllib.request
from typing import Any, Dict, Optional

from backend.services.inventory import get_product_by_barcode, normalize_barcode


def _http_get_json(url: str, timeout: float = 3.5) -> Optional[Dict[str, Any]]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "InverterWMS-Demo/1.0 (local-inventory)",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status != 200:
                return None
            return json.loads(resp.read().decode("utf-8", errors="replace"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, ValueError):
        return None


def _try_parse_structured_qr(raw_text: str) -> Optional[Dict[str, Any]]:
    """
    Extrae datos cuando el QR o código de barras viene estructurado:
    1) JSON: {"barcode":"...", "name":"...", "category":"...", "sku":"..."}
    2) GS1-128: (01)07701234567890(10)LOTE123(17)271231
    3) Clave=Valor: COD=7701;NOM=Inversor 5kW;CAT=Inversores
    4) Delimitado por '|': 770123|Inversor 5kW|Inversores|INV-01
    """
    text = str(raw_text or "").strip()
    if not text:
        return None

    # 1. JSON embebido en QR
    if text.startswith("{") and text.endswith("}"):
        try:
            obj = json.loads(text)
            if isinstance(obj, dict):
                barcode = normalize_barcode(
                    obj.get("barcode") or obj.get("codigo") or obj.get("ean") or obj.get("sku") or obj.get("id") or ""
                )
                name = str(obj.get("name") or obj.get("nombre") or obj.get("producto") or obj.get("descripcion") or "").strip()
                if barcode or name:
                    return {
                        "source": "QR JSON Embebido",
                        "format": "structured_qr",
                        "barcode": barcode or normalize_barcode(name[:24]),
                        "name": name,
                        "sku": str(obj.get("sku") or obj.get("ref") or "").strip(),
                        "category": str(obj.get("category") or obj.get("categoria") or obj.get("marca") or "").strip(),
                        "brand": str(obj.get("brand") or obj.get("marca") or "").strip(),
                        "extra": obj,
                    }
        except json.JSONDecodeError:
            pass

    # 2. GS1-128 con identificadores entre paréntesis: (01)GTIN(10)LOTE(17)VENC
    if "(01)" in text:
        gtin_m = re.search(r"\(01\)(\d{8,14})", text)
        lot_m = re.search(r"\(10\)([^\(]+)", text)
        exp_m = re.search(r"\(17\)(\d{6})", text)
        qty_m = re.search(r"\(30\)(\d+)", text)
        if gtin_m:
            gtin = gtin_m.group(1)
            extra = {}
            if lot_m:
                extra["lote"] = lot_m.group(1).strip()
            if exp_m:
                raw_exp = exp_m.group(1)
                extra["vencimiento"] = f"20{raw_exp[0:2]}-{raw_exp[2:4]}-{raw_exp[4:6]}"
            if qty_m:
                extra["unidades_empaque"] = int(qty_m.group(1))
            return {
                "source": "Etiqueta GS1-128",
                "format": "gs1",
                "barcode": normalize_barcode(gtin),
                "name": "",
                "sku": gtin,
                "category": "",
                "brand": "",
                "extra": extra,
            }

    # 3. Clave=Valor separado por ';' o ',' o líneas
    if "=" in text and any(sep in text for sep in (";", "\n", "|")):
        pairs = {}
        for part in re.split(r"[;\n|]+", text):
            if "=" in part:
                k, v = part.split("=", 1)
                pairs[k.strip().lower()] = v.strip()
        barcode = normalize_barcode(
            pairs.get("barcode") or pairs.get("cod") or pairs.get("codigo") or pairs.get("ean") or pairs.get("sku") or ""
        )
        name = pairs.get("name") or pairs.get("nom") or pairs.get("nombre") or pairs.get("producto") or ""
        if barcode or name:
            return {
                "source": "QR Clave=Valor",
                "format": "structured_qr",
                "barcode": barcode or normalize_barcode(name[:24]),
                "name": name,
                "sku": pairs.get("sku") or pairs.get("ref") or "",
                "category": pairs.get("cat") or pairs.get("categoria") or pairs.get("category") or "",
                "brand": pairs.get("marca") or pairs.get("brand") or "",
                "extra": pairs,
            }

    # 4. Formato delimitado por '|': CODIGO|NOMBRE|CATEGORIA|SKU
    if "|" in text:
        parts = [p.strip() for p in text.split("|")]
        if len(parts) >= 2 and parts[0]:
            return {
                "source": "QR Estructurado",
                "format": "structured_qr",
                "barcode": normalize_barcode(parts[0]),
                "name": parts[1] if len(parts) > 1 else "",
                "category": parts[2] if len(parts) > 2 else "",
                "sku": parts[3] if len(parts) > 3 else "",
                "brand": "",
                "extra": {"raw_parts": parts},
            }

    return None


def _lookup_external_ean(code: str) -> Optional[Dict[str, Any]]:
    """Consulta bases de datos públicas de códigos EAN/UPC (sin API key, timeout corto)."""
    if not re.fullmatch(r"\d{8,14}", code):
        return None

    # 1. Open Food Facts (muy buena cobertura en Latinoamérica/Colombia 770...)
    off = _http_get_json(f"https://world.openfoodfacts.org/api/v2/product/{code}.json")
    if off and off.get("status") == 1 and isinstance(off.get("product"), dict):
        p = off["product"]
        name = (
            p.get("product_name_es")
            or p.get("product_name")
            or p.get("generic_name_es")
            or p.get("generic_name")
            or ""
        ).strip()
        brand = str(p.get("brands") or "").split(",")[0].strip()
        cat_raw = str(p.get("categories") or "").split(",")[0].strip()
        if name:
            full_name = f"{name} ({brand})" if brand and brand.lower() not in name.lower() else name
            return {
                "source": "OpenFoodFacts",
                "barcode": code,
                "name": full_name,
                "brand": brand,
                "category": cat_raw,
                "sku": code,
                "extra": {
                    "cantidad_neta": p.get("quantity") or "",
                    "imagen_url": p.get("image_front_small_url") or "",
                },
            }

    # 2. Open Products Facts (productos no alimenticios / hogar / ferretería)
    opf = _http_get_json(f"https://world.openproductsfacts.org/api/v2/product/{code}.json")
    if opf and opf.get("status") == 1 and isinstance(opf.get("product"), dict):
        p = opf["product"]
        name = (p.get("product_name_es") or p.get("product_name") or "").strip()
        brand = str(p.get("brands") or "").split(",")[0].strip()
        cat_raw = str(p.get("categories") or "").split(",")[0].strip()
        if name:
            full_name = f"{name} ({brand})" if brand and brand.lower() not in name.lower() else name
            return {
                "source": "OpenProductsFacts",
                "barcode": code,
                "name": full_name,
                "brand": brand,
                "category": cat_raw,
                "sku": code,
                "extra": {"imagen_url": p.get("image_front_small_url") or ""},
            }

    # 3. UPCitemdb (trial público para electrónica, herramientas y consumo masivo)
    upc = _http_get_json(f"https://api.upcitemdb.com/prod/trial/lookup?upc={code}")
    if upc and upc.get("code") == "OK" and upc.get("items"):
        item = upc["items"][0]
        title = str(item.get("title") or "").strip()
        brand = str(item.get("brand") or "").strip()
        category = str(item.get("category") or "").split(">")[-1].strip()
        if title:
            return {
                "source": "UPCitemdb",
                "barcode": code,
                "name": title,
                "brand": brand,
                "category": category,
                "sku": str(item.get("model") or code).strip(),
                "extra": {"descripcion": str(item.get("description") or "")[:200]},
            }

    return None


def lookup_barcode_data(raw_input: str, allow_external: bool = True) -> Dict[str, Any]:
    """
    Extrae toda la información posible de un código de barras o QR:
    1) Parseo de QR estructurado / GS1-128 si contiene datos embebidos.
    2) Validación contra la BD local (SQLite).
    3) Consulta automática a catálogos públicos EAN/UPC si no está en BD local.
    """
    structured = _try_parse_structured_qr(raw_input)
    barcode = structured["barcode"] if structured else normalize_barcode(raw_input)

    if not barcode:
        return {
            "barcode": "",
            "found_local": False,
            "found_external": False,
            "source": None,
            "local_product": None,
            "extracted": None,
        }

    # 1. Buscar primero en base de datos local
    local_prod = get_product_by_barcode(barcode)
    if local_prod:
        return {
            "barcode": barcode,
            "found_local": True,
            "found_external": False,
            "source": "Base de Datos Local",
            "local_product": local_prod,
            "extracted": {
                "barcode": local_prod["barcode"],
                "name": local_prod["name"],
                "sku": local_prod.get("sku", ""),
                "category": local_prod.get("category", ""),
                "commercial_id": local_prod.get("commercial_id"),
                "extra": local_prod.get("extra", {}),
            },
        }

    # 2. Si el QR ya traía nombre/datos estructurados, devolverlos (y si era GS1 sin nombre, enriquecer con EAN)
    if structured and structured.get("name"):
        return {
            "barcode": barcode,
            "found_local": False,
            "found_external": True,
            "source": structured["source"],
            "local_product": None,
            "extracted": structured,
        }

    # 3. Intentar consulta en catálogos públicos EAN/UPC
    if allow_external:
        ext = _lookup_external_ean(barcode)
        if ext:
            if structured and structured.get("extra"):
                ext["extra"] = {**structured["extra"], **ext.get("extra", {})}
            return {
                "barcode": barcode,
                "found_local": False,
                "found_external": True,
                "source": ext["source"],
                "local_product": None,
                "extracted": ext,
            }

    # 4. Si era GS1 (con lote/vencimiento) sin nombre público, igual devolvemos los metadatos extraídos
    if structured:
        return {
            "barcode": barcode,
            "found_local": False,
            "found_external": True,
            "source": structured["source"],
            "local_product": None,
            "extracted": structured,
        }

    return {
        "barcode": barcode,
        "found_local": False,
        "found_external": False,
        "source": None,
        "local_product": None,
        "extracted": {"barcode": barcode, "name": "", "sku": "", "category": "", "extra": {}},
    }
