from flask import Blueprint, jsonify, request

from backend.routes.health import parse_int_arg
from backend.services.racks import (
    create_rack,
    delete_rack,
    get_warehouse_config,
    list_racks,
    seed_demo_layout,
    update_rack,
    update_warehouse_config,
)

warehouse_bp = Blueprint("warehouse", __name__, url_prefix="/api")


@warehouse_bp.get("/warehouse")
def api_get_warehouse():
    commercial_id = parse_int_arg("commercial_id")
    return jsonify(
        {
            "config": get_warehouse_config(),
            "racks": list_racks(commercial_id=commercial_id),
        }
    )


@warehouse_bp.put("/warehouse/config")
def api_update_warehouse_config():
    data = request.get_json(silent=True) or {}
    payload, status = update_warehouse_config(data)
    return jsonify(payload), status


@warehouse_bp.post("/warehouse/seed-demo")
def api_seed_demo():
    result = seed_demo_layout()
    return jsonify(result), 200


@warehouse_bp.post("/racks")
def api_create_rack():
    data = request.get_json(silent=True) or {}
    payload, status = create_rack(data)
    return jsonify(payload), status


@warehouse_bp.put("/racks/<int:rack_id>")
def api_update_rack(rack_id: int):
    data = request.get_json(silent=True) or {}
    payload, status = update_rack(rack_id, data)
    return jsonify(payload), status


@warehouse_bp.delete("/racks/<int:rack_id>")
def api_delete_rack(rack_id: int):
    payload, status = delete_rack(rack_id)
    return jsonify(payload), status
