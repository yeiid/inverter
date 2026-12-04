import io
import json
import os
import tempfile
import unittest
import urllib.parse

import backend.database as db
from app import create_app


class InverterWMSTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._orig_db_path = db.DB_PATH
        db.DB_PATH = os.path.join(self._tmp.name, "test_wms.db")
        self.app = create_app()
        self.client = self.app.test_client()

    def tearDown(self):
        db.DB_PATH = self._orig_db_path
        self._tmp.cleanup()

    def test_health_and_home(self):
        r = self.client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["status"], "ok")
        self.assertEqual(self.client.get("/").status_code, 200)

    def test_barcode_structured_extraction(self):
        qr_json = urllib.parse.quote('{"barcode":"QR-100","name":"Inversor 5kW","category":"Solar","sku":"INV-5K"}')
        r = self.client.get(f"/api/barcode/lookup?code={qr_json}&external=0").get_json()
        self.assertTrue(r["found_external"])
        self.assertEqual(r["barcode"], "QR-100")
        self.assertEqual(r["extracted"]["name"], "Inversor 5kW")

        qr_gs1 = urllib.parse.quote("(01)07701234567890(10)LOT99(17)271231")
        r = self.client.get(f"/api/barcode/lookup?code={qr_gs1}&external=0").get_json()
        self.assertEqual(r["barcode"], "07701234567890")
        self.assertEqual(r["extracted"]["extra"]["lote"], "LOT99")

    def test_commercial_sectorization_and_antiduplication(self):
        seed = self.client.post("/api/warehouse/seed-demo").get_json()
        self.assertTrue(seed["seeded"])
        self.assertEqual(seed["commercials_created"], 3)

        coms = self.client.get("/api/commercials").get_json()["commercials"]
        com_norte = next(c for c in coms if c["code"] == "COM-N")

        # Anti-duplicidad por código de barras
        dup = self.client.post("/api/products", json={"barcode": "7701001000011", "name": "Duplicado"})
        self.assertEqual(dup.status_code, 409)
        self.assertEqual(dup.get_json()["duplicate_type"], "barcode")

        # Filtrado por comercial
        wh = self.client.get(f"/api/warehouse?commercial_id={com_norte['id']}").get_json()
        self.assertEqual(len(wh["racks"]), 3)
        self.assertEqual(wh["racks"][0]["slots_per_level"], 2)

        prods = self.client.get(f"/api/products?commercial_id={com_norte['id']}").get_json()["products"]
        self.assertEqual(len(prods), 3)

    def test_digital_twin_2_in_1_and_excel_optimization(self):
        self.client.post("/api/warehouse/seed-demo")
        coms = self.client.get("/api/commercials").get_json()["commercials"]
        com_norte = next(c for c in coms if c["code"] == "COM-N")

        # Ruta manual Gemelo Digital + captura QR 2-en-1
        r = self.client.post("/api/routes", json={"route_name": "Ruta Hoy", "commercial_id": com_norte["id"]})
        self.assertEqual(r.status_code, 201)
        rid = r.get_json()["route"]["id"]

        r = self.client.post(
            f"/api/routes/{rid}/scan-add",
            json={"barcode": "QR-NEW-55", "quantity": 3, "create_if_missing": True, "name": "Regulador 60A"},
        )
        self.assertEqual(r.status_code, 201)
        self.assertTrue(r.get_json()["created_in_inventory"])
        self.assertEqual(r.get_json()["product"]["commercial_id"], com_norte["id"])

        # Excel dinámico con columna Comercial + optimización 2D + exportación
        sample = self.client.get("/api/excel/sample").data
        insp = self.client.post(
            "/api/excel/inspect",
            data={"file": (io.BytesIO(sample), "rutas.xlsx")},
            content_type="multipart/form-data",
        ).get_json()
        self.assertEqual(insp["suggested_mapping"]["commercial_col"], "Comercial")

        imp = self.client.post(
            "/api/excel/import",
            data={"file": (io.BytesIO(sample), "rutas.xlsx"), "mapping": json.dumps(insp["suggested_mapping"])},
            content_type="multipart/form-data",
        )
        self.assertEqual(imp.status_code, 201)
        route_norte = imp.get_json()["routes"][0]
        self.assertLess(route_norte["optimized_distance"], route_norte["original_distance"])
        self.assertEqual(self.client.get(f"/api/routes/{route_norte['id']}/export").status_code, 200)


if __name__ == "__main__":
    unittest.main()
