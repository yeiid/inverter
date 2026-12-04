from flask import Flask

from backend.routes.commercials import commercials_bp
from backend.routes.health import health_bp
from backend.routes.inventory import inventory_bp
from backend.routes.routes_picking import routes_picking_bp
from backend.routes.warehouse import warehouse_bp


def register_blueprints(app: Flask) -> None:
    """Registra todos los módulos REST por dominio."""
    for bp in (health_bp, commercials_bp, inventory_bp, warehouse_bp, routes_picking_bp):
        app.register_blueprint(bp)
