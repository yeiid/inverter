"""WSGI entrypoint para despliegue remoto/producción (Gunicorn, Waitress, Docker)."""

from app import create_app

app = create_app()
