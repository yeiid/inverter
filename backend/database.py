import os
import sqlite3
from contextlib import contextmanager

from backend.config import Config

DB_PATH = Config.DB_PATH


def get_connection() -> sqlite3.Connection:
    db_dir = os.path.dirname(os.path.abspath(DB_PATH))
    if db_dir:
        os.makedirs(db_dir, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    return conn


@contextmanager
def db_session():
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """Inicializa las tablas base de SQLite (estructura modular y extensible)."""
    with db_session() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS warehouse_config (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                name TEXT NOT NULL DEFAULT 'Bodega Principal',
                grid_cols INTEGER NOT NULL DEFAULT 14,
                grid_rows INTEGER NOT NULL DEFAULT 10,
                start_x INTEGER NOT NULL DEFAULT 0,
                start_y INTEGER NOT NULL DEFAULT 0,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            INSERT OR IGNORE INTO warehouse_config (id, name, grid_cols, grid_rows, start_x, start_y)
            VALUES (1, 'Bodega Principal', 14, 10, 0, 0);

            CREATE TABLE IF NOT EXISTS racks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                aisle TEXT NOT NULL DEFAULT '',
                x INTEGER NOT NULL,
                y INTEGER NOT NULL,
                width INTEGER NOT NULL DEFAULT 2,
                height INTEGER NOT NULL DEFAULT 1,
                levels INTEGER NOT NULL DEFAULT 3,
                slots_per_level INTEGER NOT NULL DEFAULT 2,
                color TEXT NOT NULL DEFAULT '#3b82f6',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                barcode TEXT UNIQUE NOT NULL,
                sku TEXT NOT NULL DEFAULT '',
                name TEXT NOT NULL,
                name_normalized TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT '',
                stock INTEGER NOT NULL DEFAULT 0,
                rack_id INTEGER REFERENCES racks(id) ON DELETE SET NULL,
                rack_level INTEGER DEFAULT 1,
                rack_slot INTEGER DEFAULT 1,
                extra_json TEXT NOT NULL DEFAULT '{}',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
            CREATE INDEX IF NOT EXISTS idx_products_name_norm ON products(name_normalized);
            CREATE INDEX IF NOT EXISTS idx_products_rack ON products(rack_id);

            CREATE TABLE IF NOT EXISTS excel_imports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT NOT NULL,
                headers_json TEXT NOT NULL,
                mapping_json TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS picking_routes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                import_id INTEGER REFERENCES excel_imports(id) ON DELETE CASCADE,
                route_name TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'pending',
                original_distance REAL NOT NULL DEFAULT 0,
                optimized_distance REAL NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS picking_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                route_id INTEGER NOT NULL REFERENCES picking_routes(id) ON DELETE CASCADE,
                original_order INTEGER NOT NULL,
                optimized_order INTEGER NOT NULL,
                barcode TEXT NOT NULL,
                product_name TEXT NOT NULL DEFAULT '',
                quantity REAL NOT NULL DEFAULT 1,
                picked_quantity REAL NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'pending',
                product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
                extra_json TEXT NOT NULL DEFAULT '{}'
            );

            CREATE TABLE IF NOT EXISTS commercials (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                sector TEXT NOT NULL DEFAULT '',
                color TEXT NOT NULL DEFAULT '#3b82f6',
                notes TEXT NOT NULL DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE INDEX IF NOT EXISTS idx_picking_items_route ON picking_items(route_id);
            """
        )

        # Migraciones seguras para bases de datos existentes
        def ensure_column(table: str, col: str, definition: str) -> None:
            cols = [r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()]
            if col not in cols:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} {definition}")

        ensure_column("picking_routes", "notes", "TEXT NOT NULL DEFAULT ''")
        ensure_column("racks", "commercial_id", "INTEGER REFERENCES commercials(id) ON DELETE SET NULL")
        ensure_column("products", "commercial_id", "INTEGER REFERENCES commercials(id) ON DELETE SET NULL")
        ensure_column("products", "rack_module", "INTEGER NOT NULL DEFAULT 1")
        ensure_column("picking_routes", "commercial_id", "INTEGER REFERENCES commercials(id) ON DELETE SET NULL")
