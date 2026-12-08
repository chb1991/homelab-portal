import json
import os
import tempfile
import threading
import unittest

from portal.storage import DeviceStore, MAX_BACKUPS, RevisionConflictError


class TestStorage(unittest.TestCase):
    def test_v1_migration_and_revision_lock(self):
        with tempfile.TemporaryDirectory() as td:
            data_file = os.path.join(td, "devices.json")
            # Write legacy v1 plain array format
            legacy = [{"id": "nas", "name": "Old NAS", "url": "http://192.168.2.99:10100", "site": "A"}]
            with open(data_file, "w", encoding="utf-8") as f:
                json.dump(legacy, f)

            store = DeviceStore(data_file)
            snap = store.get_snapshot()
            self.assertEqual(snap["schema_version"], 2)
            self.assertEqual(snap["revision"], 1)
            self.assertEqual(snap["devices"][0]["url"], "http://192.168.2.99:10100")

            # Optimistic lock succeeds with matching revision
            snap2 = store.save_devices([], expected_revision=1)
            self.assertEqual(snap2["revision"], 2)
            self.assertEqual(snap2["devices"], [])

            # Stale revision triggers conflict
            with self.assertRaises(RevisionConflictError) as ctx:
                store.save_devices(legacy, expected_revision=1)
            self.assertEqual(ctx.exception.current_revision, 2)

    def test_backups_cap_and_corrupt_recovery(self):
        with tempfile.TemporaryDirectory() as td:
            data_file = os.path.join(td, "devices.json")
            store = DeviceStore(data_file)
            for i in range(15):
                rev = store.get_snapshot()["revision"]
                store.save_devices(
                    [{"id": f"d{i}", "name": f"Dev {i}", "url": f"http://192.168.1.{i + 2}", "site": "A"}],
                    expected_revision=rev,
                )
            backups = store.list_backups()
            self.assertLessEqual(len(backups), MAX_BACKUPS)
            self.assertGreater(len(backups), 0)

            # Corrupt main devices.json and verify automatic recovery on reload
            with open(data_file, "w", encoding="utf-8") as f:
                f.write("{corrupted json!!!")
            recovered_store = DeviceStore(data_file)
            self.assertEqual(len(recovered_store.get_snapshot()["devices"]), 1)

    def test_concurrent_writes(self):
        with tempfile.TemporaryDirectory() as td:
            data_file = os.path.join(td, "devices.json")
            store = DeviceStore(data_file)
            errors = []

            def worker(idx):
                for _ in range(20):
                    rev = store.get_snapshot()["revision"]
                    try:
                        store.save_devices(
                            [{"id": f"t{idx}", "name": f"T{idx}", "url": f"http://192.168.1.{idx + 10}", "site": "A"}],
                            expected_revision=rev,
                        )
                        return
                    except RevisionConflictError:
                        continue
                    except Exception as exc:
                        errors.append(exc)
                        return

            threads = [threading.Thread(target=worker, args=(i,)) for i in range(10)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()

            self.assertEqual(errors, [])
            self.assertEqual(store.get_snapshot()["revision"], 10)


if __name__ == "__main__":
    unittest.main()
