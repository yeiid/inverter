import os

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DATA_DIR = os.path.join(BASE_DIR, "data")


class Config:
    """Configuración centralizada por variables de entorno (PC, Termux, Docker y Remoto)."""

    HOST: str = os.environ.get("HOST", "0.0.0.0")
    PORT: int = int(os.environ.get("PORT", "5000"))
    DEBUG: bool = os.environ.get("FLASK_DEBUG", "0").lower() in ("1", "true", "yes")
    USE_SSL: bool = os.environ.get("USE_SSL", "0").lower() in ("1", "true", "yes")

    DATA_DIR: str = os.environ.get("DATA_DIR", DEFAULT_DATA_DIR)
    DB_PATH: str = os.environ.get("DB_PATH", os.path.join(DATA_DIR, "warehouse.db"))

    MAX_CONTENT_LENGTH: int = int(os.environ.get("MAX_UPLOAD_MB", "16")) * 1024 * 1024
    JSON_AS_ASCII: bool = False

    # Opcional: si se define ACCESS_PIN en entorno remoto, protege la API con cabecera X-Access-Pin
    ACCESS_PIN: str = os.environ.get("ACCESS_PIN", "").strip()
