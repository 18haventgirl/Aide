"""DPAPI integration test with one disposable directory and synthetic values."""
from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location(
    "windows_key", Path(__file__).resolve().parents[2] / "scripts/windows_key.py")
keys = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(keys)


class WindowsKeyTest(unittest.TestCase):
    def test_rejects_plain_http_before_storage(self):
        with self.assertRaises(ValueError):
            keys.save_key("http://localhost:8010/v1", "placeholder")

    @unittest.skipUnless(sys.platform == "win32", "requires Windows DPAPI")
    def test_current_user_roundtrip_isolated_by_endpoint_and_explicit_rotation(self):
        base = "https://example.invalid/v1"
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, LOCALAPPDATA=directory):
            with self.assertRaises(ValueError):
                keys.load_key(base)
            keys.save_key(base, "fictional-first-token")
            self.assertEqual(keys.load_key(base + "/"), "fictional-first-token")
            files = list(Path(directory).rglob("*.dpapi"))
            self.assertEqual(len(files), 1)
            self.assertNotIn(b"fictional-first-token", files[0].read_bytes())
            with self.assertRaises(ValueError):
                keys.load_key(base + "/different")
            with self.assertRaises(ValueError):
                keys.save_key(base, "fictional-next-token")
            self.assertEqual(keys.load_key(base), "fictional-first-token")
            keys.save_key(base, "fictional-next-token", replace=True)
            self.assertEqual(keys.load_key(base), "fictional-next-token")
            files[0].write_bytes(b"invalid test data")
            with self.assertRaises(ValueError):
                keys.load_key(base)


if __name__ == "__main__":
    unittest.main()
