import io
import json
from typing import Any, Dict, List

from flask import Blueprint, jsonify, request, send_file

from backend.database import db_session
from backend.services.barcode_lookup import lookup_barcode_data
from backend.services.commercials import (
    create_commercial,
    delete_commercial,
    get_or_create_commercial_by_name,
    list_commercials,
    update_commercial,
)
from backend.services.excel_parser import (
    export_optimized_route_excel_bytes,
    generate_sample_excel_bytes,
    group_rows_by_route,
    inspect_excel,
    read_tabular_file,
)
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
from backend.services.optimizer import optimize_picking_sequence
from backend.services.racks import (
    create_rack,
    delete_rack,
    get_warehouse_config,
    list_racks,
    seed_demo_layout,
    update_rack,
    update_warehouse_config,
)

api_bp = Blueprint("api", __name__, url_prefix="/api")


def _parse_int_arg(name: str):
    raw = request.args.get(name, "")
    return int(raw) if raw and raw.isdigit() else None


# ---------------------------------------------------------------------------
# Comerciales (Sectorización) y Extracción Inteligente de Códigos de Barras
# ---------------------------------------------------------------------------
@api_bp.get("/commercials")
def api_list_commercials():
    return jsonify({"commercials": list_commercials()})


@api_bp.post("/commercials")
def api_create_commercial():
    data = request.get_json(silent=True) or {}
    payload, status = create_commercial(data)
    return jsonify(payload), status


@api_bp.put("/commercials/<int:commercial_id>")
def api_update_commercial(commercial_id: int):
    data = request.get_json(silent=True) or {}
    payload, status = update_commercial(commercial_id, data)
    return jsonify(payload), status


@api_bp.delete("/commercials/<int:commercial_id>")
def api_delete_commercial(commercial_id: int):
    payload, status = delete_commercial(commercial_id)
    return jsonify(payload), status


@api_bp.get("/barcode/lookup")
def api_barcode_lookup():
    """Extrae datos del código de barras / QR (BD local + QR estructurado/GS1 + catálogos públicos EAN/UPC)."""
    code = request.args.get("code", "")
    allow_ext = request.args.get("external", "1").lower() not in ("0", "false", "no")
    return jsonify(lookup_barcode_data(code, allow_external=allow_ext))


# ---------------------------------------------------------------------------
# Dashboard / Resumen
# ---------------------------------------------------------------------------
@api_bp.get("/dashboard")
def get_dashboard():
    commercial_id = _parse_int_arg("commercial_id")
    with db_session() as conn:
        if commercial_id is not None:
            prod_stats = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_products,
                    COALESCE(SUM(stock), 0) AS total_stock,
                    SUM(CASE WHEN rack_id IS NOT NULL THEN 1 ELSE 0 END) AS located_products,
                    SUM(CASE WHEN rack_id IS NULL THEN 1 ELSE 0 END) AS unlocated_products
                FROM products
                WHERE commercial_id = ?
                """,
                (commercial_id,),
            ).fetchone()
            rack_count = conn.execute(
                "SELECT COUNT(*) AS c FROM racks WHERE commercial_id = ?", (commercial_id,)
            ).fetchone()["c"]
            route_count = conn.execute(
                "SELECT COUNT(*) AS c FROM picking_routes WHERE commercial_id = ?", (commercial_id,)
            ).fetchone()["c"]
        else:
            prod_stats = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_products,
                    COALESCE(SUM(stock), 0) AS total_stock,
                    SUM(CASE WHEN rack_id IS NOT NULL THEN 1 ELSE 0 END) AS located_products,
                    SUM(CASE WHEN rack_id IS NULL THEN 1 ELSE 0 END) AS unlocated_products
                FROM products
                """
            ).fetchone()
            rack_count = conn.execute("SELECT COUNT(*) AS c FROM racks").fetchone()["c"]
            route_count = conn.execute("SELECT COUNT(*) AS c FROM picking_routes").fetchone()["c"]

        commercial_count = conn.execute("SELECT COUNT(*) AS c FROM commercials").fetchone()["c"]

    return jsonify(
        {
            "total_products": prod_stats["total_products"] or 0,
            "total_stock": prod_stats["total_stock"] or 0,
            "located_products": prod_stats["located_products"] or 0,
            "unlocated_products": prod_stats["unlocated_products"] or 0,
            "total_racks": rack_count,
            "total_routes": route_count,
            "total_commercials": commercial_count,
        }
    )


# ---------------------------------------------------------------------------
# Inventario y Anti-Duplicidad
# ---------------------------------------------------------------------------
@api_bp.get("/products")
def api_list_products():
    search = request.args.get("search", "")
    rack_id = _parse_int_arg("rack_id")
    commercial_id = _parse_int_arg("commercial_id")
    only_unassigned = request.args.get("unassigned", "").lower() in ("1", "true", "yes")
    products = list_products(
        search=search,
        rack_id=rack_id,
        only_unassigned=only_unassigned,
        commercial_id=commercial_id,
    )
    return jsonify({"products": products})


@api_bp.get("/products/check")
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


@api_bp.post("/products")
def api_create_product():
    data = request.get_json(silent=True) or {}
    payload, status = create_product(data)
    return jsonify(payload), status


@api_bp.put("/products/<int:product_id>")
def api_update_product(product_id: int):
    data = request.get_json(silent=True) or {}
    payload, status = update_product(product_id, data)
    return jsonify(payload), status


@api_bp.post("/products/<int:product_id>/adjust-stock")
def api_adjust_stock(product_id: int):
    data = request.get_json(silent=True) or {}
    delta = int(data.get("delta", 1))
    rack_id = data["rack_id"] if "rack_id" in data else "__KEEP__"
    rack_level = data.get("rack_level")
    rack_slot = data.get("rack_slot")
    payload, status = adjust_stock(product_id, delta, rack_id, rack_level, rack_slot)
    return jsonify(payload), status


@api_bp.delete("/products/<int:product_id>")
def api_delete_product(product_id: int):
    payload, status = delete_product(product_id)
    return jsonify(payload), status


# ---------------------------------------------------------------------------
# Bodega y Racks 2D
# ---------------------------------------------------------------------------
@api_bp.get("/warehouse")
def api_get_warehouse():
    commercial_id = _parse_int_arg("commercial_id")
    return jsonify(
        {
            "config": get_warehouse_config(),
            "racks": list_racks(commercial_id=commercial_id),
        }
    )


@api_bp.put("/warehouse/config")
def api_update_warehouse_config():
    data = request.get_json(silent=True) or {}
    payload, status = update_warehouse_config(data)
    return jsonify(payload), status


@api_bp.post("/warehouse/seed-demo")
def api_seed_demo():
    result = seed_demo_layout()
    return jsonify(result), 200


@api_bp.post("/racks")
def api_create_rack():
    data = request.get_json(silent=True) or {}
    payload, status = create_rack(data)
    return jsonify(payload), status


@api_bp.put("/racks/<int:rack_id>")
def api_update_rack(rack_id: int):
    data = request.get_json(silent=True) or {}
    payload, status = update_rack(rack_id, data)
    return jsonify(payload), status


@api_bp.delete("/racks/<int:rack_id>")
def api_delete_rack(rack_id: int):
    payload, status = delete_rack(rack_id)
    return jsonify(payload), status


# ---------------------------------------------------------------------------
# Excel Dinámico y Rutas de Picking
# ---------------------------------------------------------------------------
@api_bp.get("/excel/sample")
def api_download_sample_excel():
    data = generate_sample_excel_bytes()
    return send_file(
        io.BytesIO(data),
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name="plantilla_rutas_picking_demo.xlsx",
    )


@api_bp.post("/excel/inspect")
def api_inspect_excel():
    if "file" not in request.files:
        return jsonify({"error": "Debes adjuntar un archivo Excel (.xlsx) o CSV."}), 400
    f = request.files["file"]
    if not f.filename:
        return jsonify({"error": "Archivo sin nombre."}), 400
    try:
        info = inspect_excel(f.read(), f.filename)
        return jsonify(info)
    except Exception as exc:
        return jsonify({"error": f"No se pudo leer el archivo: {exc}"}), 400


def _enrich_and_optimize_items(raw_items: List[Dict[str, Any]], conn) -> Dict[str, Any]:
    cfg = conn.execute("SELECT start_x, start_y FROM warehouse_config WHERE id = 1").fetchone()
    start_x, start_y = float(cfg["start_x"]), float(cfg["start_y"])

    enriched = []
    for it in raw_items:
        barcode = normalize_barcode(it.get("barcode", ""))
        prod = None
        if barcode:
            prod = conn.execute(
                """
                SELECT p.id, p.name, p.rack_id, p.rack_level, p.rack_slot,
                       r.code AS rack_code, r.aisle AS rack_aisle,
                       r.x AS rack_x, r.y AS rack_y, r.width AS rack_width, r.height AS rack_height
                FROM products p
                LEFT JOIN racks r ON p.rack_id = r.id
                WHERE p.barcode = ?
                """,
                (barcode,),
            ).fetchone()

        entry = dict(it)
        entry["barcode"] = barcode
        if prod:
            entry["product_id"] = prod["id"]
            entry["catalog_name"] = prod["name"]
            entry["rack_id"] = prod["rack_id"]
            entry["rack_code"] = prod["rack_code"]
            entry["rack_aisle"] = prod["rack_aisle"]
            entry["rack_x"] = prod["rack_x"]
            entry["rack_y"] = prod["rack_y"]
            entry["rack_width"] = prod["rack_width"]
            entry["rack_height"] = prod["rack_height"]
            entry["rack_level"] = prod["rack_level"]
            entry["rack_slot"] = prod["rack_slot"]
        else:
            entry["product_id"] = None
            entry["catalog_name"] = None
            entry["rack_id"] = None
            entry["rack_x"] = None
            entry["rack_y"] = None
        enriched.append(entry)

    return optimize_picking_sequence(enriched, start_x=start_x, start_y=start_y)


@api_bp.post("/excel/import")
def api_import_excel():
    if "file" not in request.files:
        return jsonify({"error": "Debes adjuntar un archivo Excel (.xlsx) o CSV."}), 400
    f = request.files["file"]
    mapping_raw = request.form.get("mapping", "{}")
    try:
        mapping = json.loads(mapping_raw)
    except json.JSONDecodeError:
        return jsonify({"error": "Mapeo de columnas inválido."}), 400

    try:
        headers, rows = read_tabular_file(f.read(), f.filename or "archivo.xlsx")
    except Exception as exc:
        return jsonify({"error": f"Error leyendo el archivo: {exc}"}), 400

    grouped = group_rows_by_route(rows, mapping)
    if not grouped:
        return jsonify({"error": "No se encontraron filas válidas con el mapeo seleccionado."}), 400

    fallback_commercial_raw = request.form.get("commercial_id", "")
    fallback_commercial_id = int(fallback_commercial_raw) if fallback_commercial_raw.isdigit() else None

    created_routes = []
    # Pre-resolver comerciales por nombre fuera de la transacción principal para evitar lock en SQLite
    route_commercial_ids: Dict[str, Any] = {}
    for route_name, route_items in grouped.items():
        first_com = next((it.get("commercial_name") for it in route_items if it.get("commercial_name")), "")
        if first_com:
            route_commercial_ids[route_name] = get_or_create_commercial_by_name(first_com)
        else:
            route_commercial_ids[route_name] = fallback_commercial_id

    with db_session() as conn:
        imp_cur = conn.execute(
            "INSERT INTO excel_imports (filename, headers_json, mapping_json) VALUES (?, ?, ?)",
            (
                f.filename or "archivo.xlsx",
                json.dumps(headers, ensure_ascii=False),
                json.dumps(mapping, ensure_ascii=False),
            ),
        )
        import_id = imp_cur.lastrowid

        for route_name, route_items in grouped.items():
            opt = _enrich_and_optimize_items(route_items, conn)
            com_id = route_commercial_ids.get(route_name)
            r_cur = conn.execute(
                """
                INSERT INTO picking_routes (import_id, route_name, commercial_id, status, original_distance, optimized_distance)
                VALUES (?, ?, ?, 'pending', ?, ?)
                """,
                (import_id, route_name, com_id, opt["original_distance"], opt["optimized_distance"]),
            )
            route_id = r_cur.lastrowid

            for it in opt["items"]:
                conn.execute(
                    """
                    INSERT INTO picking_items (
                        route_id, original_order, optimized_order, barcode,
                        product_name, quantity, picked_quantity, status, product_id, extra_json
                    ) VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', ?, ?)
                    """,
                    (
                        route_id,
                        it["original_order"],
                        it["optimized_order"],
                        it["barcode"],
                        it["product_name"],
                        it["quantity"],
                        it.get("product_id"),
                        json.dumps(it.get("extra", {}), ensure_ascii=False),
                    ),
                )

            created_routes.append(
                {
                    "id": route_id,
                    "route_name": route_name,
                    "commercial_id": com_id,
                    "item_count": len(opt["items"]),
                    "original_distance": opt["original_distance"],
                    "optimized_distance": opt["optimized_distance"],
                    "saved_percent": opt["saved_percent"],
                }
            )

    return jsonify({"import_id": import_id, "routes": created_routes}), 201


def _load_route_detail(route_id: int, conn) -> Dict[str, Any]:
    route_row = conn.execute(
        """
        SELECT pr.*, c.code AS commercial_code, c.name AS commercial_name, c.color AS commercial_color
        FROM picking_routes pr
        LEFT JOIN commercials c ON pr.commercial_id = c.id
        WHERE pr.id = ?
        """,
        (route_id,),
    ).fetchone()
    if not route_row:
        return {}
    route = dict(route_row)

    item_rows = conn.execute(
        """
        SELECT
            pi.*,
            p.name AS catalog_name,
            p.stock AS catalog_stock,
            p.rack_id,
            p.rack_level,
            p.rack_slot,
            r.code AS rack_code,
            r.name AS rack_name,
            r.aisle AS rack_aisle,
            r.x AS rack_x,
            r.y AS rack_y,
            r.width AS rack_width,
            r.height AS rack_height
        FROM picking_items pi
        LEFT JOIN products p ON (pi.product_id = p.id OR (pi.product_id IS NULL AND pi.barcode != '' AND p.barcode = pi.barcode))
        LEFT JOIN racks r ON p.rack_id = r.id
        WHERE pi.route_id = ?
        ORDER BY pi.optimized_order ASC, pi.id ASC
        """,
        (route_id,),
    ).fetchall()

    items = []
    for row in item_rows:
        d = dict(row)
        try:
            d["extra"] = json.loads(d.pop("extra_json", "{}") or "{}")
        except json.JSONDecodeError:
            d["extra"] = {}
        items.append(d)

    saved_dist = round(max(0.0, route["original_distance"] - route["optimized_distance"]), 2)
    saved_pct = (
        round((saved_dist / route["original_distance"]) * 100.0, 1)
        if route["original_distance"] > 0
        else 0.0
    )
    route["saved_distance"] = saved_dist
    route["saved_percent"] = saved_pct
    route["items"] = items
    return route


@api_bp.get("/routes")
def api_list_routes():
    commercial_id = _parse_int_arg("commercial_id")
    where_sql = "WHERE pr.commercial_id = ?" if commercial_id is not None else ""
    params = [commercial_id] if commercial_id is not None else []
    with db_session() as conn:
        rows = conn.execute(
            f"""
            SELECT
                pr.*,
                c.code AS commercial_code,
                c.name AS commercial_name,
                c.color AS commercial_color,
                ei.filename,
                COUNT(pi.id) AS total_items,
                SUM(CASE WHEN pi.status = 'picked' THEN 1 ELSE 0 END) AS picked_items
            FROM picking_routes pr
            LEFT JOIN commercials c ON pr.commercial_id = c.id
            LEFT JOIN excel_imports ei ON pr.import_id = ei.id
            LEFT JOIN picking_items pi ON pi.route_id = pr.id
            {where_sql}
            GROUP BY pr.id
            ORDER BY pr.id DESC
            """,
            params,
        ).fetchall()
        routes = []
        for r in rows:
            d = dict(r)
            saved = round(max(0.0, d["original_distance"] - d["optimized_distance"]), 2)
            d["saved_distance"] = saved
            d["saved_percent"] = (
                round((saved / d["original_distance"]) * 100.0, 1)
                if d["original_distance"] > 0
                else 0.0
            )
            routes.append(d)
        return jsonify({"routes": routes})


@api_bp.get("/routes/<int:route_id>")
def api_get_route(route_id: int):
    with db_session() as conn:
        route = _load_route_detail(route_id, conn)
        if not route:
            return jsonify({"error": "Ruta no encontrada."}), 404
        return jsonify({"route": route})


@api_bp.post("/routes/<int:route_id>/reoptimize")
def api_reoptimize_route(route_id: int):
    """Recalcula el enlace con el inventario actual y vuelve a optimizar el recorrido 2D."""
    with db_session() as conn:
        exists = conn.execute("SELECT id FROM picking_routes WHERE id = ?", (route_id,)).fetchone()
        if not exists:
            return jsonify({"error": "Ruta no encontrada."}), 404

        raw_rows = conn.execute(
            "SELECT * FROM picking_items WHERE route_id = ? ORDER BY original_order ASC",
            (route_id,),
        ).fetchall()
        raw_items = [dict(r) for r in raw_rows]

        opt = _enrich_and_optimize_items(raw_items, conn)
        conn.execute(
            "UPDATE picking_routes SET original_distance = ?, optimized_distance = ? WHERE id = ?",
            (opt["original_distance"], opt["optimized_distance"], route_id),
        )
        for it in opt["items"]:
            conn.execute(
                "UPDATE picking_items SET optimized_order = ?, product_id = ? WHERE id = ?",
                (it["optimized_order"], it.get("product_id"), it["id"]),
            )
        route = _load_route_detail(route_id, conn)
        return jsonify({"route": route})


@api_bp.post("/routes/<int:route_id>/pick")
def api_pick_item(route_id: int):
    """Marca un ítem como recogido (por item_id o validando el código de barras escaneado)."""
    data = request.get_json(silent=True) or {}
    item_id = data.get("item_id")
    barcode = normalize_barcode(data.get("barcode", ""))
    status_val = data.get("status", "picked")

    with db_session() as conn:
        if item_id:
            item = conn.execute(
                "SELECT * FROM picking_items WHERE id = ? AND route_id = ?",
                (item_id, route_id),
            ).fetchone()
        elif barcode:
            item = conn.execute(
                """
                SELECT * FROM picking_items
                WHERE route_id = ? AND barcode = ? AND status != 'picked'
                ORDER BY optimized_order ASC LIMIT 1
                """,
                (route_id, barcode),
            ).fetchone()
        else:
            return jsonify({"error": "Indica item_id o barcode."}), 400

        if not item:
            return jsonify({"error": "Ítem no encontrado o ya fue recogido en esta ruta."}), 404

        new_picked = item["quantity"] if status_val == "picked" else 0
        conn.execute(
            "UPDATE picking_items SET status = ?, picked_quantity = ? WHERE id = ?",
            (status_val, new_picked, item["id"]),
        )

        # Actualizar estado global de la ruta
        counts = conn.execute(
            """
            SELECT COUNT(*) AS total,
                   SUM(CASE WHEN status = 'picked' THEN 1 ELSE 0 END) AS done
            FROM picking_items WHERE route_id = ?
            """,
            (route_id,),
        ).fetchone()
        if counts["total"] > 0 and counts["done"] == counts["total"]:
            r_status = "completed"
        elif counts["done"] > 0:
            r_status = "in_progress"
        else:
            r_status = "pending"
        conn.execute("UPDATE picking_routes SET status = ? WHERE id = ?", (r_status, route_id))

        route = _load_route_detail(route_id, conn)
        return jsonify({"picked_item_id": item["id"], "route": route})


@api_bp.get("/routes/<int:route_id>/export")
def api_export_route(route_id: int):
    with db_session() as conn:
        route = _load_route_detail(route_id, conn)
        if not route:
            return jsonify({"error": "Ruta no encontrada."}), 404
    data = export_optimized_route_excel_bytes(route, route["items"])
    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in route["route_name"])
    return send_file(
        io.BytesIO(data),
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name=f"picking_optimizado_{safe_name}.xlsx",
    )


@api_bp.delete("/routes/<int:route_id>")
def api_delete_route(route_id: int):
    with db_session() as conn:
        cur = conn.execute("DELETE FROM picking_routes WHERE id = ?", (route_id,))
        if cur.rowcount == 0:
            return jsonify({"error": "Ruta no encontrada."}), 404
        return jsonify({"deleted": True, "id": route_id})


# ---------------------------------------------------------------------------
# Gemelo Digital: Gestión de Rutas en Vivo (Captura QR + BD 2-en-1)
# ---------------------------------------------------------------------------
def _reoptimize_route_in_conn(route_id: int, conn) -> None:
    raw_rows = conn.execute(
        "SELECT * FROM picking_items WHERE route_id = ? ORDER BY original_order ASC, id ASC",
        (route_id,),
    ).fetchall()
    raw_items = [dict(r) for r in raw_rows]
    opt = _enrich_and_optimize_items(raw_items, conn)
    conn.execute(
        "UPDATE picking_routes SET original_distance = ?, optimized_distance = ? WHERE id = ?",
        (opt["original_distance"], opt["optimized_distance"], route_id),
    )
    for it in opt["items"]:
        conn.execute(
            "UPDATE picking_items SET optimized_order = ?, product_id = ? WHERE id = ?",
            (it["optimized_order"], it.get("product_id"), it["id"]),
        )


@api_bp.post("/routes")
def api_create_manual_route():
    """Crea una ruta manualmente para armar su gemelo digital escaneando productos."""
    data = request.get_json(silent=True) or {}
    route_name = str(data.get("route_name", "")).strip()
    notes = str(data.get("notes", "")).strip()
    commercial_id = data.get("commercial_id") or None
    if commercial_id == "":
        commercial_id = None
    if not route_name:
        return jsonify({"error": "El nombre de la ruta es obligatorio (ej. Ruta Norte - Hoy)."}), 400

    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO picking_routes (import_id, route_name, notes, commercial_id, status, original_distance, optimized_distance)
            VALUES (NULL, ?, ?, ?, 'pending', 0, 0)
            """,
            (route_name, notes, commercial_id),
        )
        route = _load_route_detail(cur.lastrowid, conn)
        return jsonify({"route": route}), 201


@api_bp.post("/routes/<int:route_id>/scan-add")
def api_route_scan_add(route_id: int):
    """
    Flujo 2-en-1 del Gemelo Digital:
    1. Captura el QR / código de barras y valida al instante si el producto existe en la BD.
    2. Si no existe y create_if_missing=True, lo crea en el inventario (anti-duplicidad).
    3. Lo agrega (o suma cantidad si ya estaba) a la ruta actual y re-optimiza el recorrido 2D.
    """
    data = request.get_json(silent=True) or {}
    barcode = normalize_barcode(data.get("barcode", ""))
    if not barcode:
        return jsonify({"error": "El código QR o de barras es obligatorio."}), 400

    try:
        quantity = float(data.get("quantity", 1) or 1)
    except (TypeError, ValueError):
        quantity = 1.0
    if quantity <= 0:
        return jsonify({"error": "La cantidad debe ser mayor que 0."}), 400

    create_if_missing = bool(data.get("create_if_missing", False))
    existing_prod = get_product_by_barcode(barcode)
    created_in_inventory = False

    if not existing_prod:
        if not create_if_missing:
            return jsonify(
                {
                    "found_in_db": False,
                    "barcode": barcode,
                    "message": "Producto no encontrado en la base de datos. Completa el nombre para registrarlo en el inventario y agregarlo a la ruta.",
                }
            ), 200

        commercial_id = data.get("commercial_id") or None
        if commercial_id in ("", None):
            with db_session() as conn:
                r_row = conn.execute("SELECT commercial_id FROM picking_routes WHERE id = ?", (route_id,)).fetchone()
                if r_row and r_row["commercial_id"]:
                    commercial_id = r_row["commercial_id"]

        prod_payload = {
            "barcode": barcode,
            "name": data.get("name", ""),
            "sku": data.get("sku", ""),
            "category": data.get("category", ""),
            "stock": data.get("stock", int(quantity)),
            "rack_id": data.get("rack_id") or None,
            "rack_level": data.get("rack_level", 1),
            "rack_slot": data.get("rack_slot", 1),
            "commercial_id": commercial_id,
            "confirm_similar_name": bool(data.get("confirm_similar_name", True)),
        }
        res, status = create_product(prod_payload)
        if status >= 400:
            return jsonify(res), status
        existing_prod = res["product"]
        created_in_inventory = True

    with db_session() as conn:
        route_exists = conn.execute("SELECT id FROM picking_routes WHERE id = ?", (route_id,)).fetchone()
        if not route_exists:
            return jsonify({"error": "Ruta no encontrada."}), 404

        # Si el mismo código ya está en la ruta, sumamos la cantidad para evitar duplicar filas
        existing_item = conn.execute(
            "SELECT * FROM picking_items WHERE route_id = ? AND barcode = ? LIMIT 1",
            (route_id, barcode),
        ).fetchone()

        if existing_item:
            new_qty = float(existing_item["quantity"]) + quantity
            conn.execute(
                "UPDATE picking_items SET quantity = ?, product_id = ?, product_name = ? WHERE id = ?",
                (new_qty, existing_prod["id"], existing_prod["name"], existing_item["id"]),
            )
            action = "updated_quantity"
        else:
            max_ord = conn.execute(
                "SELECT COALESCE(MAX(original_order), 0) AS m FROM picking_items WHERE route_id = ?",
                (route_id,),
            ).fetchone()["m"]
            conn.execute(
                """
                INSERT INTO picking_items (
                    route_id, original_order, optimized_order, barcode,
                    product_name, quantity, picked_quantity, status, product_id, extra_json
                ) VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', ?, '{}')
                """,
                (
                    route_id,
                    max_ord + 1,
                    max_ord + 1,
                    barcode,
                    existing_prod["name"],
                    quantity,
                    existing_prod["id"],
                ),
            )
            action = "added"

        _reoptimize_route_in_conn(route_id, conn)
        route = _load_route_detail(route_id, conn)

    return jsonify(
        {
            "found_in_db": not created_in_inventory,
            "created_in_inventory": created_in_inventory,
            "action": action,
            "product": existing_prod,
            "route": route,
        }
    ), 201 if created_in_inventory else 200


@api_bp.put("/routes/<int:route_id>/items/<int:item_id>")
def api_update_route_item(route_id: int, item_id: int):
    data = request.get_json(silent=True) or {}
    try:
        quantity = float(data.get("quantity", 1))
    except (TypeError, ValueError):
        return jsonify({"error": "Cantidad inválida."}), 400
    if quantity <= 0:
        return jsonify({"error": "La cantidad debe ser mayor que 0."}), 400

    with db_session() as conn:
        cur = conn.execute(
            "UPDATE picking_items SET quantity = ? WHERE id = ? AND route_id = ?",
            (quantity, item_id, route_id),
        )
        if cur.rowcount == 0:
            return jsonify({"error": "Ítem no encontrado en esta ruta."}), 404
        route = _load_route_detail(route_id, conn)
        return jsonify({"route": route})


@api_bp.delete("/routes/<int:route_id>/items/<int:item_id>")
def api_delete_route_item(route_id: int, item_id: int):
    with db_session() as conn:
        cur = conn.execute(
            "DELETE FROM picking_items WHERE id = ? AND route_id = ?",
            (item_id, route_id),
        )
        if cur.rowcount == 0:
            return jsonify({"error": "Ítem no encontrado en esta ruta."}), 404
        _reoptimize_route_in_conn(route_id, conn)
        route = _load_route_detail(route_id, conn)
        return jsonify({"route": route})

