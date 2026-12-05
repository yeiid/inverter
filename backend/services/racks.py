from typing import Any, Dict, List, Optional, Tuple

from backend.database import db_session


def get_warehouse_config() -> Dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM warehouse_config WHERE id = 1").fetchone()
        return dict(row)


def update_warehouse_config(data: Dict[str, Any]) -> Tuple[Dict[str, Any], int]:
    current = get_warehouse_config()
    name = str(data.get("name", current["name"])).strip() or "Bodega Principal"
    grid_cols = max(6, min(30, int(data.get("grid_cols", current["grid_cols"]))))
    grid_rows = max(6, min(24, int(data.get("grid_rows", current["grid_rows"]))))
    start_x = max(0, min(grid_cols - 1, int(data.get("start_x", current["start_x"]))))
    start_y = max(0, min(grid_rows - 1, int(data.get("start_y", current["start_y"]))))

    with db_session() as conn:
        conn.execute(
            """
            UPDATE warehouse_config
            SET name = ?, grid_cols = ?, grid_rows = ?, start_x = ?, start_y = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = 1
            """,
            (name, grid_cols, grid_rows, start_x, start_y),
        )
        row = conn.execute("SELECT * FROM warehouse_config WHERE id = 1").fetchone()
        return {"config": dict(row)}, 200


def list_racks(commercial_id: Optional[int] = None) -> List[Dict[str, Any]]:
    with db_session() as conn:
        where_sql = "WHERE r.commercial_id = ?" if commercial_id is not None else ""
        params = [commercial_id] if commercial_id is not None else []

        rack_rows = conn.execute(
            f"""
            SELECT
                r.*,
                c.code AS commercial_code,
                c.name AS commercial_name,
                c.color AS commercial_color,
                COUNT(p.id) AS product_count,
                COALESCE(SUM(p.stock), 0) AS total_stock
            FROM racks r
            LEFT JOIN commercials c ON r.commercial_id = c.id
            LEFT JOIN products p ON p.rack_id = r.id
            {where_sql}
            GROUP BY r.id
            ORDER BY r.aisle, r.code
            """,
            params,
        ).fetchall()
        racks = [dict(r) for r in rack_rows]

        prod_rows = conn.execute(
            """
            SELECT id, barcode, name, stock, rack_id, rack_module, rack_level, rack_slot, commercial_id
            FROM products
            WHERE rack_id IS NOT NULL
            ORDER BY rack_module, rack_level, rack_slot, name
            """
        ).fetchall()
        by_rack: Dict[int, List[Dict[str, Any]]] = {}
        for p in prod_rows:
            by_rack.setdefault(p["rack_id"], []).append(dict(p))

        for rack in racks:
            rack["products"] = by_rack.get(rack["id"], [])
        return racks


def _rectangles_overlap(
    ax: int, ay: int, aw: int, ah: int,
    bx: int, by: int, bw: int, bh: int,
) -> bool:
    return not (ax + aw <= bx or bx + bw <= ax or ay + ah <= by or by + bh <= ay)


def create_rack(data: Dict[str, Any]) -> Tuple[Dict[str, Any], int]:
    code = str(data.get("code", "")).strip().upper()
    name = str(data.get("name", "")).strip() or code
    aisle = str(data.get("aisle", "")).strip()
    if not code:
        return {"error": "El código del rack es obligatorio (ej. R-A1)."}, 400

    cfg = get_warehouse_config()
    x = int(data.get("x", 0))
    y = int(data.get("y", 0))
    width = max(1, min(6, int(data.get("width", 2))))
    height = max(1, min(6, int(data.get("height", 1))))
    levels = max(1, min(10, int(data.get("levels", 3))))
    slots_per_level = max(1, min(20, int(data.get("slots_per_level", 2))))
    color = str(data.get("color", "#3b82f6")).strip() or "#3b82f6"
    commercial_id = data.get("commercial_id") or None
    if commercial_id == "":
        commercial_id = None

    if x < 0 or y < 0 or x + width > cfg["grid_cols"] or y + height > cfg["grid_rows"]:
        return {"error": "El rack se sale de los límites del plano 2D de la bodega."}, 400

    with db_session() as conn:
        dup = conn.execute("SELECT id FROM racks WHERE code = ?", (code,)).fetchone()
        if dup:
            return {"error": f"Ya existe un rack con el código {code}."}, 409

        others = conn.execute("SELECT code, x, y, width, height FROM racks").fetchall()
        for o in others:
            if _rectangles_overlap(x, y, width, height, o["x"], o["y"], o["width"], o["height"]):
                return {"error": f"La posición se superpone con el rack {o['code']}."}, 409

        cur = conn.execute(
            """
            INSERT INTO racks (code, name, aisle, x, y, width, height, levels, slots_per_level, color, commercial_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (code, name, aisle, x, y, width, height, levels, slots_per_level, color, commercial_id),
        )
        row = conn.execute(
            """
            SELECT r.*, c.code AS commercial_code, c.name AS commercial_name, c.color AS commercial_color
            FROM racks r LEFT JOIN commercials c ON r.commercial_id = c.id
            WHERE r.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        rack = dict(row)
        rack["product_count"] = 0
        rack["total_stock"] = 0
        rack["products"] = []
        return {"rack": rack}, 201


def update_rack(rack_id: int, data: Dict[str, Any]) -> Tuple[Dict[str, Any], int]:
    cfg = get_warehouse_config()
    with db_session() as conn:
        current = conn.execute("SELECT * FROM racks WHERE id = ?", (rack_id,)).fetchone()
        if not current:
            return {"error": "Rack no encontrado."}, 404

        code = str(data.get("code", current["code"])).strip().upper()
        name = str(data.get("name", current["name"])).strip() or code
        aisle = str(data.get("aisle", current["aisle"])).strip()
        x = int(data.get("x", current["x"]))
        y = int(data.get("y", current["y"]))
        width = max(1, min(6, int(data.get("width", current["width"]))))
        height = max(1, min(6, int(data.get("height", current["height"]))))
        levels = max(1, min(10, int(data.get("levels", current["levels"]))))
        slots_per_level = max(1, min(20, int(data.get("slots_per_level", current["slots_per_level"]))))
        color = str(data.get("color", current["color"])).strip() or current["color"]
        commercial_id = current["commercial_id"]
        if "commercial_id" in data:
            commercial_id = data["commercial_id"] if data["commercial_id"] not in ("", None) else None

        if x < 0 or y < 0 or x + width > cfg["grid_cols"] or y + height > cfg["grid_rows"]:
            return {"error": "El rack se sale de los límites del plano 2D."}, 400

        dup = conn.execute("SELECT id FROM racks WHERE code = ? AND id != ?", (code, rack_id)).fetchone()
        if dup:
            return {"error": f"Ya existe otro rack con el código {code}."}, 409

        others = conn.execute("SELECT code, x, y, width, height FROM racks WHERE id != ?", (rack_id,)).fetchall()
        for o in others:
            if _rectangles_overlap(x, y, width, height, o["x"], o["y"], o["width"], o["height"]):
                return {"error": f"La posición se superpone con el rack {o['code']}."}, 409

        conn.execute(
            """
            UPDATE racks
            SET code = ?, name = ?, aisle = ?, x = ?, y = ?, width = ?, height = ?,
                levels = ?, slots_per_level = ?, color = ?, commercial_id = ?
            WHERE id = ?
            """,
            (code, name, aisle, x, y, width, height, levels, slots_per_level, color, commercial_id, rack_id),
        )
        row = conn.execute(
            """
            SELECT r.*, c.code AS commercial_code, c.name AS commercial_name, c.color AS commercial_color
            FROM racks r LEFT JOIN commercials c ON r.commercial_id = c.id
            WHERE r.id = ?
            """,
            (rack_id,),
        ).fetchone()
        return {"rack": dict(row)}, 200


def delete_rack(rack_id: int) -> Tuple[Dict[str, Any], int]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM racks WHERE id = ?", (rack_id,))
        if cur.rowcount == 0:
            return {"error": "Rack no encontrado."}, 404
        return {"deleted": True, "id": rack_id}, 200


def seed_demo_layout() -> Dict[str, Any]:
    """Crea comerciales, racks 2D sectorizados (2 posiciones por nivel) y productos demo."""
    with db_session() as conn:
        existing_racks = conn.execute("SELECT COUNT(*) AS c FROM racks").fetchone()["c"]
        if existing_racks > 0:
            return {"seeded": False, "message": "La bodega ya tiene racks creados."}

        demo_commercials = [
            ("COM-N", "Carlos Ruiz (Norte)", "Sector Norte", "#3b82f6", "Línea Inversores y Alta Rotación"),
            ("COM-C", "Laura Gómez (Centro)", "Sector Centro", "#10b981", "Cableado y Protecciones"),
            ("COM-S", "Andrés Pérez (Sur)", "Sector Sur", "#f59e0b", "Paneles y Baterías"),
        ]
        com_ids = {}
        for cm in demo_commercials:
            conn.execute(
                "INSERT OR IGNORE INTO commercials (code, name, sector, color, notes) VALUES (?, ?, ?, ?, ?)",
                cm,
            )
            com_ids[cm[0]] = conn.execute("SELECT id FROM commercials WHERE code = ?", (cm[0],)).fetchone()["id"]

        demo_racks = [
            ("R-A1", "Rack A1 - Alta Rotación", "Pasillo A", 2, 1, 3, 1, 3, 2, "#3b82f6", com_ids["COM-N"]),
            ("R-A2", "Rack A2 - Alta Rotación", "Pasillo A", 6, 1, 3, 1, 3, 2, "#3b82f6", com_ids["COM-N"]),
            ("R-A3", "Rack A3 - Alta Rotación", "Pasillo A", 10, 1, 3, 1, 3, 2, "#3b82f6", com_ids["COM-N"]),
            ("R-B1", "Rack B1 - Media Rotación", "Pasillo B", 2, 4, 3, 1, 4, 2, "#10b981", com_ids["COM-C"]),
            ("R-B2", "Rack B2 - Media Rotación", "Pasillo B", 6, 4, 3, 1, 4, 2, "#10b981", com_ids["COM-C"]),
            ("R-B3", "Rack B3 - Media Rotación", "Pasillo B", 10, 4, 3, 1, 4, 2, "#10b981", com_ids["COM-C"]),
            ("R-C1", "Rack C1 - Voluminosos", "Pasillo C", 2, 7, 3, 1, 2, 2, "#f59e0b", com_ids["COM-S"]),
            ("R-C2", "Rack C2 - Voluminosos", "Pasillo C", 6, 7, 3, 1, 2, 2, "#f59e0b", com_ids["COM-S"]),
            ("R-C3", "Rack C3 - Voluminosos", "Pasillo C", 10, 7, 3, 1, 2, 2, "#f59e0b", com_ids["COM-S"]),
        ]
        rack_ids = {}
        for r in demo_racks:
            cur = conn.execute(
                """
                INSERT INTO racks (code, name, aisle, x, y, width, height, levels, slots_per_level, color, commercial_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                r,
            )
            rack_ids[r[0]] = cur.lastrowid

        demo_products = [
            ("7701001000011", "INV-001", "Inversor Solar 3kW", "inversor solar 3kw", "Inversores", 12, rack_ids["R-A1"], 1, 1, com_ids["COM-N"]),
            ("7701001000028", "INV-002", "Inversor Híbrido 5kW", "inversor hibrido 5kw", "Inversores", 8, rack_ids["R-A3"], 1, 2, com_ids["COM-N"]),
            ("7701001000035", "BAT-010", "Batería Litio 48V 100Ah", "bateria litio 48v 100ah", "Baterías", 15, rack_ids["R-C3"], 1, 1, com_ids["COM-S"]),
            ("7701001000042", "PAN-550", "Panel Solar 550W Mono", "panel solar 550w mono", "Paneles", 40, rack_ids["R-C1"], 1, 2, com_ids["COM-S"]),
            ("7701001000059", "CON-MC4", "Conector MC4 Par IP67", "conector mc4 par ip67", "Accesorios", 120, rack_ids["R-A2"], 2, 1, com_ids["COM-N"]),
            ("7701001000066", "CAB-006", "Cable Solar 6mm Rojo (Rollo)", "cable solar 6mm rojo rollo", "Cableado", 25, rack_ids["R-B1"], 2, 1, com_ids["COM-C"]),
            ("7701001000073", "BRE-DC2", "Breaker DC 2P 63A", "breaker dc 2p 63a", "Protección", 35, rack_ids["R-B2"], 1, 2, com_ids["COM-C"]),
            ("7701001000080", "DPS-1000", "Protector Sobretensión DPS 1000V", "protector sobretension dps 1000v", "Protección", 20, rack_ids["R-B3"], 3, 2, com_ids["COM-C"]),
        ]
        for p in demo_products:
            conn.execute(
                """
                INSERT OR IGNORE INTO products (
                    barcode, sku, name, name_normalized, category,
                    stock, rack_id, rack_level, rack_slot, commercial_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                p,
            )

        return {
            "seeded": True,
            "commercials_created": len(demo_commercials),
            "racks_created": len(demo_racks),
            "products_created": len(demo_products),
        }
