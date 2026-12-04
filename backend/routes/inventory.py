from flask import Blueprint, jsonify, request

from backend.routes.health import parse_int_arg
from backend.services.barcode_lookup import lookup_barcode_data
from backend.services.inventory import (
    adjust_stock,
    create_product,
    delete_product,
    find_similar_names,
    get_product_by_barcode,
    list_products,
    normalize_barcode,
    update_product,
)

inventory_bp = Blueprint("inventory", __name__, url_prefix="/api")


@inventory_bp.get("/barcode/lookup")
def api_barcode_lookup():
    """Extrae datos del código de barras / QR (BD local + QR estructurado/GS1 + catálogos públicos EAN/UPC)."""
    code = request.args.get("code", "")
    allow_ext = request.args.get("external", "1").lower() not in ("0", "false", "no")
    return jsonify(lookup_barcode_data(code, allow_external=allow_ext))


@inventory_bp.get("/products")
def api_list_products():
    search = request.args.get("search", "")
    rack_id = parse_int_arg("rack_id")
    commercial_id = parse_int_arg("commercial_id")
    only_unassigned = request.args.get("unassigned", "").lower() in ("1", "true", "yes")
    products = list_products(
        search=search,
        rack_id=rack_id,
        only_unassigned=only_unassigned,
        commercial_id=commercial_id,
    )
    return jsonify({"products": products})


@inventory_bp.get("/products/check")
def api_check_product():
    barcode = request.args.get("barcode", "")
    name = request.args.get("name", "")
    existing = get_product_by_barcode(barcode) if barcode else None
    similar = find_similar_names(name) if name else []
    return jsonify(
        {
            "normalized_barcode": normalize_barcode(barcode),
            "exists": existing is not None,
            "existing_product": existing,
            "similar_products": similar,
        }
    )


@inventory_bp.post("/products")
def api_create_product():
    data = request.get_json(silent=True) or {}
    payload, status = create_product(data)
    return jsonify(payload), status


@inventory_bp.put("/products/<int:product_id>")
def api_update_product(product_id: int):
    data = request.get_json(silent=True) or {}
    payload, status = update_product(product_id, data)
    return jsonify(payload), status


@inventory_bp.post("/products/<int:product_id>/adjust-stock")
def api_adjust_stock(product_id: int):
    data = request.get_json(silent=True) or {}
    delta = int(data.get("delta", 1))
    rack_id = data["rack_id"] if "rack_id" in data else "__KEEP__"
    rack_level = data.get("rack_level")
    rack_slot = data.get("rack_slot")
    payload, status = adjust_stock(product_id, delta, rack_id, rack_level, rack_slot)
    return jsonify(payload), status


@inventory_bp.delete("/products/<int:product_id>")
def api_delete_product(product_id: int):
    payload, status = delete_product(product_id)
    return jsonify(payload), status
