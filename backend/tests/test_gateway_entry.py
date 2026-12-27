"""Exercise the mounted-file boundary without reading a real key or starting a server."""
import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location(
    "gateway_entry", Path(__file__).resolve().parents[2] / "deploy/gateway_entry.py")
entry = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(entry)


class GatewayEntryTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / "key"
        self.enterContext(patch.dict(os.environ, {
            "OPENAI_API_KEY": "", "OPENAI_API_BASE_URL": "https://gateway.invalid/v1/",
            "OPENAI_CHAT_MODEL": "openai/tools", "AIDE_TEXT_CHAT_MODEL": "text", "NODE_ENV": "production",
        }))

    def test_reads_only_the_mounted_key_and_disables_local_inference(self):
        self.path.write_bytes(b"test-value\r\n")
        entry.configure(self.path)
        self.assertEqual(os.environ["OPENAI_API_KEY"], "test-value")
        self.assertEqual(os.environ["OPENAI_BASE_URL"], "https://gateway.invalid/v1")
        self.assertEqual(os.environ["OPENAI_CHAT_MODEL"], "tools")
        self.assertEqual(os.environ["AIDE_TEXT_CHAT_MODEL"], "text")
        self.assertEqual(os.environ["AIDE_ENABLE_AGENTS"], "true")
        self.assertEqual(os.environ["AIDE_PARSER_MODE"], "local")
        self.assertEqual(os.environ["AIDE_EXTERNAL_MCP"], "false")
        self.assertEqual(os.environ["OPENAI_AGENTS_DISABLE_TRACING"], "1")
        self.assertEqual(os.environ["HF_HUB_OFFLINE"], "1")
        with self.assertRaisesRegex(ValueError, "mounted model key"):
            entry.configure(self.path)

    def test_missing_unreadable_or_malformed_file_never_enables_chat(self):
        with self.assertRaisesRegex(ValueError, "readable"):
            entry.configure(self.path)
        self.path.write_bytes(b"private-marker")
        with patch.object(Path, "open", side_effect=PermissionError("private-marker")):
            with self.assertRaises(ValueError) as failure:
                entry.configure(self.path)
            self.assertNotIn("private-marker", str(failure.exception))
        for value in (b"", b"test-value\nextra", b"test-value ", b"key\x00", b"\xff", b"a" * 4097):
            self.path.write_bytes(value)
            with self.assertRaisesRegex(ValueError, "one nonempty ASCII token"):
                entry.configure(self.path)
        self.assertFalse(os.environ["OPENAI_API_KEY"])

    def test_invalid_destination_fails_before_secret_access(self):
        with patch.object(entry, "_credential") as key:
            for setting, value in [
                ("OPENAI_API_BASE_URL", ""), ("OPENAI_API_BASE_URL", "http://localhost:19101/v1"),
                ("OPENAI_API_BASE_URL", "https://u:private-marker@invalid.test"),
                ("OPENAI_API_BASE_URL", "https://example.test/v1?key=private-marker"),
                ("AIDE_TOOL_PROTOCOL", "auto"), ("AIDE_TOOL_PROTOCOL", ""),
                ("AIDE_TEXT_CHAT_MODEL", "bad name"), ("OPENAI_CHAT_MODEL", ""),
            ]:
                with patch.dict(os.environ, {setting: value}):
                    with self.assertRaises(ValueError) as failure:
                        entry.configure(self.path)
                    self.assertNotIn("private-marker", str(failure.exception))
            key.assert_not_called()
