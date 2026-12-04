from flask import Blueprint, jsonify, request

from backend.services.commercials import (
    create_commercial,
    delete_commercial,
    list_commercials,
    update_commercial,
)

commercials_bp = Blueprint("commercials", __name__, url_prefix="/api")


@commercials_bp.get("/commercials")
def api_list_commercials():
    return jsonify({"commercials": list_commercials()})


@commercials_bp.post("/commercials")
def api_create_commercial():
    data = request.get_json(silent=True) or {}
    payload, status = create_commercial(data)
    return jsonify(payload), status


@commercials_bp.put("/commercials/<int:commercial_id>")
def api_update_commercial(commercial_id: int):
    data = request.get_json(silent=True) or {}
    payload, status = update_commercial(commercial_id, data)
    return jsonify(payload), status


@commercials_bp.delete("/commercials/<int:commercial_id>")
def api_delete_commercial(commercial_id: int):
    payload, status = delete_commercial(commercial_id)
    return jsonify(payload), status
