# Inverter WMS

Sistema modular de gestión de bodega (**WMS**): inventario por código de barras/QR con extracción automática de datos y reglas anti-duplicidad, **sectorización por comercial**, **mapa 2D de racks** (2 posiciones por nivel), **Gemelo Digital de rutas** y **optimización de picking desde Excel**.

Diseñado para funcionar con cero fricción tanto en **Termux (Android)** y **PC local** como en **entornos remotos / Docker**.

## Arquitectura Escalable por Capas

```text
inverter/
├── app.py                     # Factory Flask + configuración + middleware remoto
├── wsgi.py                    # Entrypoint WSGI (Gunicorn / Docker / VPS)
├── Dockerfile                 # Imagen ligera lista para despliegue remoto
├── docker-compose.yml         # Persistencia SQLite en volumen ./data
├── .env.example               # Variables de entorno (PORT, DB_PATH, ACCESS_PIN...)
├── backend/
│   ├── config.py              # Configuración centralizada por entorno
│   ├── database.py            # SQLite en modo WAL (concurrencia multi-operario) + migraciones seguras
│   ├── routes/                # Capa HTTP (Blueprints separados por dominio)
│   │   ├── health.py          # /api/health, /api/dashboard
│   │   ├── commercials.py     # /api/commercials (sectorización)
│   │   ├── inventory.py       # /api/products, /api/barcode/lookup
│   │   ├── warehouse.py       # /api/warehouse, /api/racks
│   │   └── routes_picking.py  # /api/excel/*, /api/routes/*
│   └── services/              # Capa de Lógica de Negocio (independiente de HTTP)
│       ├── barcode_lookup.py  # Extracción QR JSON/GS1-128 + catálogos públicos EAN/UPC
│       ├── commercials.py     # Gestión y sectorización por comercial
│       ├── inventory.py       # Normalización y reglas anti-duplicidad
│       ├── racks.py           # Racks 2D (2 posiciones por nivel) + datos demo
│       ├── excel_parser.py    # Mapeo dinámico de columnas .xlsx/.csv + exportación
│       └── optimizer.py       # Optimización 2D (Nearest Neighbor + 2-opt Manhattan)
├── static/                    # Frontend SPA ligero sin build (Termux-friendly)
├── templates/index.html
└── tests/test_api.py          # Suite de pruebas automatizadas (unittest)
```

> **Escalabilidad futura:** la separación `routes -> services -> database` permite migrar de SQLite (WAL) a PostgreSQL, agregar autenticación por roles o nuevos módulos (lotes, recepciones, ERP) tocando únicamente la capa correspondiente.

---

## Cómo trabajar en Remoto

### 1. Clonar o actualizar desde otro equipo / Termux
```bash
git clone https://github.com/yeiid/inverter.git
cd inverter
git pull origin main
```

### 2. Ejecutar en PC (Linux)
```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python app.py
```

### 3. Ejecutar en Termux (Android)
```bash
pkg update && pkg install python git
pip install flask openpyxl
python app.py
```
- En el mismo celular abre `http://localhost:5000` (la cámara funciona directo en `localhost`).
- Para usar cámara desde otro celular en la red local: `USE_SSL=1 python app.py` y abre `https://<IP>:5000`.
- Para acceso remoto seguro fuera de la oficina, puedes exponer el puerto `5000` con **Tailscale** o **Cloudflare Tunnel** (`cloudflared tunnel --url http://localhost:5000`) y definir `ACCESS_PIN=tu-pin`.

### 4. Despliegue en Servidor Remoto con Docker
```bash
docker compose up -d --build
```
Verifica salud del servicio en `GET /api/health`.

---

## Ejecutar Pruebas Automatizadas

```bash
.venv/bin/python -m unittest discover -s tests -v
```
