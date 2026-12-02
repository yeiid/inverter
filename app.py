import os
from flask import Flask, render_template

from backend.database import init_db
from backend.routes.api import api_bp


def create_app() -> Flask:
    app = Flask(__name__, template_folder="templates", static_folder="static")
    app.config["JSON_AS_ASCII"] = False
    app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024  # 16 MB max Excel

    init_db()
    app.register_blueprint(api_bp)

    @app.get("/")
    def index():
        return render_template("index.html")

    return app


app = create_app()

if __name__ == "__main__":
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "5000"))
    use_ssl = os.environ.get("USE_SSL", "0") == "1"
    ssl_ctx = "adhoc" if use_ssl else None
    print(f"\n[Inverter WMS Demo] Servidor activo en http{'s' if use_ssl else ''}://{host}:{port}")
    app.run(host=host, port=port, debug=True, ssl_context=ssl_ctx)
