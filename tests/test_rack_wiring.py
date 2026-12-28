import json
import os
import tempfile
import unittest
import urllib.error
import urllib.request
import threading

from portal.rack_wiring import RackWiringStore, validate_racks_list
from portal.server import PortalApp, create_server
from portal.storage import RevisionConflictError


class TestRackWiring(unittest.TestCase):
    def test_validate_and_persist_roundtrip_and_conflict(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "rack_wiring.json")
            store = RackWiringStore(path)
            snap0 = store.get_snapshot()
            self.assertEqual(snap0["revision"], 1)
            self.assertEqual(snap0["racks"], [])

            sample = [
                {
                    "id": "rack_a",
                    "name": "站点 A · 弱电箱",
                    "subtitle": "主网络 · 4U",
                    "site": "站点 A",
                    "units": [
                        {
                            "id": "u_mod",
                            "name": "光猫",
                            "role": "modem",
                            "heightU": 1,
                            "ports": [
                                {"id": "p_pon", "label": "PON", "kind": "fiber", "speed": "1G", "group": "uplink"},
                                {"id": "p_l1", "label": "LAN1", "kind": "rj45_25g", "speed": "2.5G", "group": "main"},
                            ],
                        },
                        {
                            "id": "u_rt",
                            "name": "主路由",
                            "role": "router",
                            "heightU": 1,
                            "deviceId": "dev-1",
                            "ports": [
                                {"id": "p_wan", "label": "WAN", "kind": "rj45_25g", "speed": "2.5G", "group": "main"},
                                {"id": "p_l1", "label": "L1", "kind": "rj45", "speed": "1G", "group": "main"},
                            ],
                        },
                    ],
                    "cables": [
                        {
                            "id": "c_1",
                            "fromUnit": "u_mod",
                            "fromPort": "p_l1",
                            "toUnit": "u_rt",
                            "toPort": "p_wan",
                            "color": "cyan",
                            "label": "2.5G WAN",
                            "note": "Cat6A",
                        },
                        # Orphan cable should be safely dropped
                        {
                            "id": "c_bad",
                            "fromUnit": "u_missing",
                            "fromPort": "p_1",
                            "toUnit": "u_rt",
                            "toPort": "p_l1",
                            "color": "green",
                        },
                    ],
                }
            ]
            snap1 = store.save_racks(sample, expected_revision=1)
            self.assertEqual(snap1["revision"], 2)
            self.assertEqual(len(snap1["racks"]), 1)
            self.assertEqual(len(snap1["racks"][0]["cables"]), 1)
            self.assertEqual(snap1["racks"][0]["cables"][0]["label"], "2.5G WAN")

            with self.assertRaises(RevisionConflictError):
                store.save_racks(sample, expected_revision=1)

            # Reload from disk
            store2 = RackWiringStore(path)
            self.assertEqual(store2.get_snapshot()["revision"], 2)
            self.assertEqual(store2.get_snapshot()["racks"][0]["name"], "站点 A · 弱电箱")

    def test_corrupted_file_quarantined_and_readonly(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "rack_wiring.json")
            with open(path, "w", encoding="utf-8") as f:
                f.write("{broken json")
            store = RackWiringStore(path)
            self.assertTrue(store.recovery_status()["readOnly"])
            corrupts = [n for n in os.listdir(tmp) if ".corrupt." in n]
            self.assertEqual(len(corrupts), 1)

    def test_http_api_auth_and_save(self):
        with tempfile.TemporaryDirectory() as tmp:
            data_file = os.path.join(tmp, "devices.json")
            cfg_file = os.path.join(tmp, "config.json")
            with open(cfg_file, "w", encoding="utf-8") as f:
                json.dump({"security": {"admin_token": "secret-tok-380", "private_only": False}}, f)
            app = PortalApp(
                html_dir=tmp,
                data_file=data_file,
                ts_sock=os.path.join(tmp, "ts.sock"),
                config_file=cfg_file,
            )
            srv = create_server("127.0.0.1", 0, app)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                base = f"http://127.0.0.1:{port}"
                # GET works without admin token
                with urllib.request.urlopen(f"{base}/api/rack-wiring", timeout=3) as resp:
                    body = json.loads(resp.read().decode("utf-8"))
                    self.assertTrue(body["ok"])
                    self.assertEqual(body["revision"], 1)

                # POST without admin token -> 401
                req_no_auth = urllib.request.Request(
                    f"{base}/api/rack-wiring",
                    data=json.dumps({"expectedRevision": 1, "racks": []}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(req_no_auth, timeout=3)
                self.assertEqual(ctx.exception.code, 401)

                # POST with valid token -> 200
                payload = {
                    "expectedRevision": 1,
                    "racks": [
                        {
                            "id": "r1",
                            "name": "测试机柜",
                            "units": [{"id": "u1", "name": "交换机", "role": "switch", "ports": [{"id": "p1", "label": "1", "kind": "rj45"}]}],
                            "cables": [],
                        }
                    ],
                }
                req_ok = urllib.request.Request(
                    f"{base}/api/rack-wiring",
                    data=json.dumps(payload).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "Origin": base,
                        "X-Portal-Token": "secret-tok-380",
                    },
                    method="POST",
                )
                with urllib.request.urlopen(req_ok, timeout=3) as resp:
                    saved = json.loads(resp.read().decode("utf-8"))
                    self.assertTrue(saved["ok"])
                    self.assertEqual(saved["revision"], 2)
                    self.assertEqual(saved["racks"][0]["name"], "测试机柜")
            finally:
                srv.shutdown()
                srv.server_close()

    def test_v3174_wifi_port_teal_cable_and_self_portal_unit(self):
        cleaned = validate_racks_list([
            {
                "id": "r_wifi",
                "name": "嘉森小区 · 弱电箱 / 机柜",
                "units": [
                    {
                        "id": "u_mi",
                        "name": "小米 BE6500 Pro",
                        "role": "router",
                        "ports": [
                            {"id": "p_wan", "label": "WAN/L1", "kind": "rj45_25g"},
                            {"id": "p_wifi5", "label": "Wi-Fi", "kind": "wifi", "speed": "5G"},
                        ],
                    },
                    {
                        "id": "u_dell",
                        "name": "Dell 3681",
                        "role": "server",
                        "deviceId": "self:portal",
                        "ports": [
                            {"id": "p_eth0", "label": "ETH0", "kind": "rj45", "speed": "1G"},
                            {"id": "p_wifi5", "label": "Wi-Fi", "kind": "wifi", "speed": "5G", "group": "uplink"},
                        ],
                    },
                ],
                "cables": [
                    {
                        "id": "c_wifi",
                        "fromUnit": "u_mi",
                        "fromPort": "p_wifi5",
                        "toUnit": "u_dell",
                        "toPort": "p_wifi5",
                        "color": "teal",
                        "label": "5G Wi-Fi",
                        "note": "CHB@ROOM_5G",
                    }
                ],
            }
        ])
        u_mi = cleaned[0]["units"][0]
        u_dell = cleaned[0]["units"][1]
        c_wifi = cleaned[0]["cables"][0]
        self.assertEqual(u_mi["ports"][1]["kind"], "wifi")
        self.assertEqual(u_mi["ports"][1]["group"], "uplink")
        self.assertEqual(u_dell["deviceId"], "self:portal")
        self.assertEqual(c_wifi["color"], "teal")
        self.assertEqual(c_wifi["label"], "5G Wi-Fi")


if __name__ == "__main__":
    unittest.main()
