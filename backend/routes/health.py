from flask import Blueprint, jsonify, request

from backend.database import db_session

health_bp = Blueprint("health", __name__, url_prefix="/api")


def parse_int_arg(name: str):
    raw = request.args.get(name, "")
    return int(raw) if raw and raw.isdigit() else None


@health_bp.get("/health")
def api_health():
    """Endpoint de salud para monitoreo remoto, Docker, Termux y balanceadores."""
    with db_session() as conn:
        conn.execute("SELECT 1").fetchone()
    return jsonify({"status": "ok", "service": "inverter-wms", "db": "sqlite-wal"}), 200


@health_bp.get("/dashboard")
def get_dashboard():
    commercial_id = parse_int_arg("commercial_id")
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
