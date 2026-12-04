from flask import Flask, jsonify, render_template, request

from backend.config import Config
from backend.database import init_db
from backend.routes import register_blueprints


def create_app() -> Flask:
    app = Flask(__name__, template_folder="templates", static_folder="static")
    app.config["JSON_AS_ASCII"] = Config.JSON_AS_ASCII
    app.config["MAX_CONTENT_LENGTH"] = Config.MAX_CONTENT_LENGTH

    init_db()
    register_blueprints(app)

    @app.before_request
    def check_optional_access_pin():
        """Si se configura ACCESS_PIN en el entorno remoto, exige X-Access-Pin en /api/* (excepto /api/health)."""
        if not Config.ACCESS_PIN:
            return None
        if request.path.startswith("/api/") and request.path != "/api/health":
            pin = request.headers.get("X-Access-Pin", "") or request.args.get("pin", "")
            if pin != Config.ACCESS_PIN:
                return jsonify({"error": "Acceso denegado: PIN inválido."}), 401
        return None

    @app.errorhandler(413)
    def handle_file_too_large(_err):
        return jsonify({"error": "El archivo supera el tamaño máximo permitido."}), 413

    @app.get("/")
    def index():
        return render_template("index.html")

    return app


app = create_app()

if __name__ == "__main__":
    ssl_ctx = "adhoc" if Config.USE_SSL else None
    proto = "https" if Config.USE_SSL else "http"
    print(f"\n[Inverter WMS] Servidor activo en {proto}://{Config.HOST}:{Config.PORT}")
    app.run(host=Config.HOST, port=Config.PORT, debug=Config.DEBUG, ssl_context=ssl_ctx)
