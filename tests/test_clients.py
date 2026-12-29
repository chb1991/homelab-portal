import tempfile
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
        ssids = {"5g": "HomeLab", "2.4g": "HomeLab-IoT", "guest": "Guest"}
        # Modern MiWiFi (1-based: BE6500 Pro: 1=wired, 2=2.4G, 3=5G)
        self.assertEqual(_normalize_band(1, ssids, zero_based=False), ("wired", "有线"))
        self.assertEqual(_normalize_band(2, ssids, zero_based=False), ("2.4g", "HomeLab-IoT (2.4G)"))
        self.assertEqual(_normalize_band(3, ssids, zero_based=False), ("5g", "HomeLab (5G)"))
        # Legacy MiWiFi (0-based: 0=wired, 1=2.4G, 2=5G)
        self.assertEqual(_normalize_band(0, ssids, zero_based=True), ("wired", "有线"))
        self.assertEqual(_normalize_band(1, ssids, zero_based=True), ("2.4g", "HomeLab-IoT (2.4G)"))
        self.assertEqual(_normalize_band(2, ssids, zero_based=True), ("5g", "HomeLab (5G)"))

    def test_infer_device_kind(self):
        self.assertEqual(_infer_device_kind("MacBook Pro 14", "macbook-pro"), "macbook")
        self.assertEqual(_infer_device_kind("iPhone", "iPhone"), "iphone")
        self.assertEqual(_infer_device_kind("iPad", "iPad"), "ipad")
        self.assertEqual(_infer_device_kind("M2012K11AC", ""), "android_phone")
        self.assertEqual(_infer_device_kind("打印机", "onecloud-wifi"), "printer")
        self.assertEqual(_infer_device_kind("lumi-acpartner-v3_miio93994142", ""), "ac")
        self.assertEqual(_infer_device_kind("rockrobo", ""), "vacuum")
        self.assertEqual(_infer_device_kind("zhimi-airpurifier-v6_miio75159030", ""), "air_purifier")
        self.assertEqual(_infer_device_kind("yeelink-light-lamp27_mibtDCE1", ""), "light")
        self.assertEqual(_infer_device_kind("斐讯M1", ""), "air_monitor")
        self.assertEqual(_infer_device_kind("cuco-plug-v3_mibt5992", ""), "plug")
        self.assertEqual(_infer_device_kind("弱电功耗总开关", "CC:4D:75:4F:22:CD"), "smart_switch")
        self.assertEqual(_infer_device_kind("zair-switch-zsc02w_mibt8FA7", ""), "smart_switch")
        self.assertEqual(_infer_device_kind("客厅吸顶灯", "zair-switch-zsc02w_mibt8FA7"), "light")
        self.assertEqual(_infer_device_kind("zimi-powerstrip-v2_miio48568377", ""), "powerstrip")
        self.assertEqual(_infer_device_kind("viomi-bhf_light-v1_miap3B01", ""), "bath_heater")
        self.assertEqual(_infer_device_kind("uplus-haier-0123-0a50-v5-sapkz", ""), "washer")
        self.assertEqual(_infer_device_kind("小米音箱", ""), "speaker")
        self.assertEqual(_infer_device_kind("OWRT", ""), "router")
        self.assertEqual(_infer_device_kind("QCA4002", ""), "iot")
        self.assertEqual(_infer_device_kind("客厅设备", "", "nas"), "nas")

    def test_collect_merges_miwifi_and_portal_devices(self):
        payload = {
            "ok": True,
            "enabled": True,
            "routerLabel": "小米路由器",
            "wanUpBps": 200000,
            "wanDownBps": 1500000,
            "bandMap": {"5g": "Home", "2.4g": "Home"},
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
                    "type": 1,
                    "authority": {"wan": 0},
                    "pctlv2": 1,
                    "ip": [{"ip": "10.0.0.10", "downspeed": "0", "upspeed": "0", "online": "7200"}],
                    "statistics": {"downspeed": "0", "upspeed": "0", "online": "7200"},
                },
                {
                    "mac": "11:22:33:44:55:66",
                    "name": "iPhone",
                    "oname": "iPhone",
                    "online": 1,
                    "type": 3,
                    "authority": {"wan": 1},
                    "pctlv2": 0,
                    "ip": [{"ip": "10.0.0.212", "downspeed": "512", "upspeed": "128", "online": "1800"}],
                    "statistics": {"downspeed": "512", "upspeed": "128", "online": "1800"},
                },
            ],
        }
        store = _FakeStore([{"id": "dev-1", "name": "打印机", "localUrl": "http://10.0.0.45:631", "image": "devices/printer.webp", "type": "printer"}])
        col = NetworkClientsCollector(_FakeInternet(payload), store)
        snap = col.get_snapshot(force=True)
        self.assertTrue(snap["ok"])
        self.assertEqual(snap["summary"]["total"], 3)
        self.assertEqual(snap["summary"]["online"], 3)
        self.assertEqual(snap["summary"]["band5g"], 1)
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

    def test_presence_alias_enriches_name_and_kind(self):
        payload = {
            "ok": True,
            "enabled": True,
            "routerLabel": "小米路由器",
            "wanUpBps": 0,
            "wanDownBps": 0,
            "bandMap": {"2.4g": "Home"},
            "staticMacs": [],
            "cumByMac": {},
            "rawList": [
                {
                    "mac": "34:5B:BB:CB:B4:1E",
                    "name": "QCA4002",
                    "oname": "QCA4002",
                    "online": 1,
                    "type": 2,
                    "authority": {"wan": 1},
                    "pctlv2": 0,
                    "ip": [{"ip": "10.0.0.53", "downspeed": "0", "upspeed": "0", "online": "100"}],
                    "statistics": {"downspeed": "0", "upspeed": "0", "online": "100"},
                }
            ],
        }
        cfg = {"lan_clients": [{"name": "测试洗衣机", "ip": "10.0.0.53", "mac": "34:5B:BB:CB:B4:1E"}]}
        with tempfile.TemporaryDirectory() as td:
            col = NetworkClientsCollector(_FakeInternet(payload), _FakeStore(), config_getter=lambda: cfg, data_dir=td)
            snap = col.get_snapshot(force=True)
            self.assertEqual(snap["clients"][0]["name"], "测试洗衣机")
            self.assertEqual(snap["clients"][0]["subtitle"], "QCA4002")
            self.assertEqual(snap["clients"][0]["kind"], "washer")

            # Custom alias overrides lan_clients and persists atomically across restarts
            col.set_alias("34:5B:BB:CB:B4:1E", "阳台洗衣机")
            col2 = NetworkClientsCollector(_FakeInternet(payload), _FakeStore(), config_getter=lambda: cfg, data_dir=td)
            snap2 = col2.get_snapshot(force=True)
            self.assertEqual(snap2["clients"][0]["name"], "阳台洗衣机")
            self.assertEqual(snap2["clients"][0]["customAlias"], "阳台洗衣机")

            # Empty alias clears override and restores lan_clients name
            col2.set_alias("34:5B:BB:CB:B4:1E", "")
            snap3 = col2.get_snapshot(force=True)
            self.assertEqual(snap3["clients"][0]["name"], "测试洗衣机")
            self.assertEqual(snap3["clients"][0]["customAlias"], "")

            # Hide / restore persists atomically and updates visible summary counts
            col2.set_hidden("34:5B:BB:CB:B4:1E", True)
            col3 = NetworkClientsCollector(_FakeInternet(payload), _FakeStore(), config_getter=lambda: cfg, data_dir=td)
            snap4 = col3.get_snapshot(force=True)
            self.assertTrue(snap4["clients"][0]["hidden"])
            self.assertEqual(snap4["summary"]["total"], 0)
            self.assertEqual(snap4["summary"]["hiddenCount"], 1)
            col3.set_hidden("34:5B:BB:CB:B4:1E", False)
            snap5 = col3.get_snapshot(force=True)
            self.assertFalse(snap5["clients"][0]["hidden"])
            self.assertEqual(snap5["summary"]["total"], 1)
            self.assertEqual(snap5["summary"]["hiddenCount"], 0)

            with self.assertRaises(ValueError):
                col2.set_alias("not-a-mac", "bad")

    def test_secondary_router_hardware_family_match(self):
        payload = {
            "ok": True,
            "enabled": True,
            "routerLabel": "小米路由器",
            "wanUpBps": 50000,
            "wanDownBps": 200000,
            "bandMap": {"5g": "Home"},
            "staticMacs": [],
            "cumByMac": {},
            "rawList": [
                {
                    "mac": "AA:11:22:33:44:55",
                    "name": "亚瑟openwrt",
                    "oname": "JDCloud-AX1800",
                    "online": 1,
                    "type": 1,
                    "authority": {"wan": 1},
                    "pctlv2": 0,
                    "ip": [{"ip": "192.168.31.22", "downspeed": "4800", "upspeed": "1200", "online": "3600"}],
                    "statistics": {"downspeed": "4800", "upspeed": "1200", "online": "3600"},
                }
            ],
        }
        store = _FakeStore([
            {"id": "dev-jdcloud", "name": "京东云 AX1800 Pro", "url": "http://192.168.10.1", "icon": "router"}
        ])
        col = NetworkClientsCollector(_FakeInternet(payload), store)
        snap = col.get_snapshot(force=True)
        self.assertEqual(snap["clients"][0]["portalDeviceId"], "dev-jdcloud")
        self.assertEqual(snap["clients"][0]["downBps"], 4800)


if __name__ == "__main__":
    unittest.main()
