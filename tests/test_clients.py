import unittest

from portal.clients import NetworkClientsCollector, _infer_device_kind, _normalize_band


class _FakeInternet:
    def __init__(self, payload):
        self._payload = payload
        self.calls = 0

    def fetch_miwifi_clients(self):
        self.calls += 1
        return self._payload


class _FakeStore:
    def __init__(self, devices=None):
        self._devices = devices or []

    def list_devices(self):
        return list(self._devices)


class TestNetworkClientsCollector(unittest.TestCase):
    def test_band_normalization_with_wifi_map(self):
        bmap = {1: {"band": "5g", "ssid": "HomeLab"}, 2: {"band": "2.4g", "ssid": "HomeLab-IoT"}}
        self.assertEqual(_normalize_band(0, bmap), ("wired", "有线"))
        self.assertEqual(_normalize_band(1, bmap), ("5g", "HomeLab (5G)"))
        self.assertEqual(_normalize_band(2, bmap), ("2.4g", "HomeLab-IoT (2.4G)"))

    def test_infer_device_kind(self):
        self.assertEqual(_infer_device_kind("MacBook Pro 14", "macbook-pro"), "laptop")
        self.assertEqual(_infer_device_kind("打印机", "onecloud-wifi"), "printer")
        self.assertEqual(_infer_device_kind("lumi-acpartner-v3", ""), "iot")
        self.assertEqual(_infer_device_kind("客厅设备", "", "nas"), "nas")

    def test_collect_merges_miwifi_and_portal_devices(self):
        payload = {
            "ok": True,
            "enabled": True,
            "routerLabel": "小米路由器",
            "wanUpBps": 200000,
            "wanDownBps": 1500000,
            "bandMap": {1: {"band": "5g", "ssid": "Home"}, 2: {"band": "2.4g", "ssid": "Home"}},
            "staticMacs": ["00:11:22:33:44:55"],
            "cumByMac": {
                "00:11:22:33:44:55": {"download": 104857600, "upload": 5242880, "downspeed": 1000, "upspeed": 500},
            },
            "rawList": [
                {
                    "mac": "00:11:22:33:44:55",
                    "name": "打印机",
                    "oname": "print-srv",
                    "online": 1,
                    "type": 2,
                    "authority": {"wan": 1},
                    "pctlv2": 0,
                    "ip": [{"ip": "10.0.0.45", "downspeed": "1024", "upspeed": "256", "online": "3600"}],
                    "statistics": {"downspeed": "1024", "upspeed": "256", "online": "3600"},
                },
                {
                    "mac": "AA:BB:CC:DD:EE:FF",
                    "name": "工作站",
                    "oname": "workstation",
                    "online": 1,
                    "type": 0,
                    "authority": {"wan": 0},
                    "pctlv2": 1,
                    "ip": [{"ip": "10.0.0.10", "downspeed": "0", "upspeed": "0", "online": "7200"}],
                    "statistics": {"downspeed": "0", "upspeed": "0", "online": "7200"},
                },
            ],
        }
        store = _FakeStore([{"id": "dev-1", "name": "打印机", "localUrl": "http://10.0.0.45:631", "image": "devices/printer.webp", "type": "printer"}])
        col = NetworkClientsCollector(_FakeInternet(payload), store)
        snap = col.get_snapshot(force=True)
        self.assertTrue(snap["ok"])
        self.assertEqual(snap["summary"]["total"], 2)
        self.assertEqual(snap["summary"]["online"], 2)
        self.assertEqual(snap["summary"]["band24g"], 1)
        self.assertEqual(snap["summary"]["wired"], 1)
        self.assertEqual(snap["summary"]["controlled"], 1)
        c0 = snap["clients"][0]
        self.assertTrue(c0["staticIp"])
        self.assertEqual(c0["portalDeviceId"], "dev-1")
        self.assertEqual(c0["portalImage"], "devices/printer.webp")
        self.assertEqual(c0["totalDownBytes"], 104857600)
        self.assertEqual(len(c0["history"]), 1)

    def test_unconfigured_miwifi_degrades_gracefully(self):
        col = NetworkClientsCollector(_FakeInternet({"ok": False, "enabled": False, "error": "miwifi_not_configured"}), _FakeStore())
        snap = col.get_snapshot(force=True)
        self.assertFalse(snap["ok"])
        self.assertEqual(snap["error"], "miwifi_not_configured")
        self.assertEqual(snap["clients"], [])


if __name__ == "__main__":
    unittest.main()
