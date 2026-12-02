# Inverter WMS Demo

Sistema demo local de gestión de bodega (WMS) diseñado para correr en **Python + SQLite** (compatible con **Termux en Android** y Linux/PC) con frontend web responsivo.

## Módulos incluidos en esta estructura base

1. **Escáner de Código de Barras e Inventario (Anti-Duplicidad)**
   - Escaneo con **cámara web / celular** (`html5-qrcode`) o pistola lectora USB/Bluetooth.
   - **Regla anti-duplicidad por código de barras**: normaliza el código y bloquea duplicados; si el producto ya existe, permite **sumar stock** o **actualizar ubicación** directamente.
   - **Alerta de nombre similar**: detecta nombres normalizados repetidos para evitar duplicados accidentales.
2. **Mapa de Bodega y Racks 2D**
   - Cuadrícula 2D interactiva: clic en celda libre para crear rack, clic en rack para inspeccionar/editar/asignar productos por nivel y posición.
   - Punto de Inicio / Despacho configurable para calcular distancias reales.
3. **Importador Dinámico de Excel + Optimización de Picking**
   - Lee cualquier archivo `.xlsx` o `.csv`, muestra vista previa y permite mapear qué columna corresponde a **Ruta**, **Código de Barras**, **Producto** y **Cantidad** (conservando todas las columnas adicionales en `extra_json`).
   - Optimiza el recorrido de picking en 2D (**Nearest Neighbor + 2-opt** con distancia Manhattan) agrupando por rack y dibujando la ruta numerada sobre el plano 2D.
   - Exporta el **Excel optimizado (`.xlsx`)** con el orden de picking y la ubicación exacta de cada producto.

## Cómo ejecutar en PC (Linux)

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python app.py
```

Abre en tu navegador: `http://localhost:5000`

## Cómo ejecutar en Termux (Android)

```bash
pkg update && pkg install python
pip install flask openpyxl
python app.py
```

- Desde el mismo celular abre `http://localhost:5000` (la cámara funciona directo en `localhost`).
- Si vas a escanear con la cámara desde **otro celular en la misma red Wi-Fi**, ejecuta con HTTPS:
  ```bash
  pip install cryptography
  USE_SSL=1 python app.py
  ```
  Y abre `https://<IP-DEL-SERVIDOR>:5000` (aceptando el certificado local).
