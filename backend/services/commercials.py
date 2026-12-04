from typing import Any, Dict, List, Optional, Tuple

from backend.database import db_session


def list_commercials() -> List[Dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT
                c.*,
                (SELECT COUNT(*) FROM racks r WHERE r.commercial_id = c.id) AS rack_count,
                (SELECT COUNT(*) FROM products p WHERE p.commercial_id = c.id) AS product_count,
                (SELECT COALESCE(SUM(p.stock), 0) FROM products p WHERE p.commercial_id = c.id) AS total_stock,
                (SELECT COUNT(*) FROM picking_routes pr WHERE pr.commercial_id = c.id) AS route_count
            FROM commercials c
            ORDER BY c.name ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]


def get_or_create_commercial_by_name(name: str) -> Optional[int]:
    """Busca un comercial por nombre o código; si no existe, lo crea automáticamente."""
    clean = str(name or "").strip()
    if not clean:
        return None
    with db_session() as conn:
        row = conn.execute(
            "SELECT id FROM commercials WHERE LOWER(name) = LOWER(?) OR UPPER(code) = UPPER(?)",
            (clean, clean),
        ).fetchone()
        if row:
            return int(row["id"])

        base_code = "".join(ch for ch in clean.upper() if ch.isalnum())[:6] or "COM"
        code = base_code
        idx = 1
        while conn.execute("SELECT 1 FROM commercials WHERE code = ?", (code,)).fetchone():
            idx += 1
            code = f"{base_code}{idx}"

        palette = ["#3b82f6", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#06b6d4"]
        count = conn.execute("SELECT COUNT(*) AS c FROM commercials").fetchone()["c"]
        color = palette[count % len(palette)]

        cur = conn.execute(
            "INSERT INTO commercials (code, name, sector, color, notes) VALUES (?, ?, '', ?, '')",
            (code, clean, color),
        )
        return int(cur.lastrowid)


def create_commercial(data: Dict[str, Any]) -> Tuple[Dict[str, Any], int]:
    name = str(data.get("name", "")).strip()
    code = str(data.get("code", "")).strip().upper()
    sector = str(data.get("sector", "")).strip()
    color = str(data.get("color", "#3b82f6")).strip() or "#3b82f6"
    notes = str(data.get("notes", "")).strip()

    if not name:
        return {"error": "El nombre del comercial es obligatorio."}, 400
    if not code:
        code = "".join(ch for ch in name.upper() if ch.isalnum())[:8] or "COM1"

    with db_session() as conn:
        dup = conn.execute("SELECT id FROM commercials WHERE code = ?", (code,)).fetchone()
        if dup:
            return {"error": f"Ya existe un comercial con el código {code}."}, 409

        cur = conn.execute(
            "INSERT INTO commercials (code, name, sector, color, notes) VALUES (?, ?, ?, ?, ?)",
            (code, name, sector, color, notes),
        )
        row = conn.execute("SELECT * FROM commercials WHERE id = ?", (cur.lastrowid,)).fetchone()
        c = dict(row)
        c.update({"rack_count": 0, "product_count": 0, "total_stock": 0, "route_count": 0})
        return {"commercial": c}, 201


def update_commercial(commercial_id: int, data: Dict[str, Any]) -> Tuple[Dict[str, Any], int]:
    with db_session() as conn:
        current = conn.execute("SELECT * FROM commercials WHERE id = ?", (commercial_id,)).fetchone()
        if not current:
            return {"error": "Comercial no encontrado."}, 404

        name = str(data.get("name", current["name"])).strip()
        code = str(data.get("code", current["code"])).strip().upper()
        sector = str(data.get("sector", current["sector"])).strip()
        color = str(data.get("color", current["color"])).strip() or current["color"]
        notes = str(data.get("notes", current["notes"])).strip()

        if not name or not code:
            return {"error": "Nombre y código son obligatorios."}, 400

        dup = conn.execute(
            "SELECT id FROM commercials WHERE code = ? AND id != ?",
            (code, commercial_id),
        ).fetchone()
        if dup:
            return {"error": f"Ya existe otro comercial con el código {code}."}, 409

        conn.execute(
            "UPDATE commercials SET code = ?, name = ?, sector = ?, color = ?, notes = ? WHERE id = ?",
            (code, name, sector, color, notes, commercial_id),
        )
        row = conn.execute("SELECT * FROM commercials WHERE id = ?", (commercial_id,)).fetchone()
        return {"commercial": dict(row)}, 200


def delete_commercial(commercial_id: int) -> Tuple[Dict[str, Any], int]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM commercials WHERE id = ?", (commercial_id,))
        if cur.rowcount == 0:
            return {"error": "Comercial no encontrado."}, 404
        return {"deleted": True, "id": commercial_id}, 200
