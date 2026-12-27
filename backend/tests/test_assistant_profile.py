"""No network, real environment credentials or provider dependencies required."""
import argparse
import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from core.model_target import ModelTarget, text_chat_target

SPEC = importlib.util.spec_from_file_location(
    "aide_chat_cli", Path(__file__).resolve().parents[2] / "scripts/assistant.py")
cli = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cli)


class ChatProfileTests(unittest.TestCase):
    def test_no_implicit_destination_or_credential_argument(self):
        with patch.dict(os.environ, {}, clear=True):
            parser = argparse.ArgumentParser()
            cli.options(parser)
            args = parser.parse_args([])
            with self.assertRaises(ValueError):
                cli.target_from(args)
            with self.assertRaises(ValueError):
                cli.read_key(False)
        with patch.dict(os.environ, OPENAI_API_KEY="env-credential",
                         OPENAI_API_BASE_URL="https://model.example/v1/", OPENAI_CHAT_MODEL="sample-model"):
            parser = argparse.ArgumentParser()
            cli.options(parser)
            args = parser.parse_args([])
            self.assertNotIn("env-credential", str(vars(args)))
            self.assertEqual(cli.target_from(args), ModelTarget("https://model.example/v1", "sample-model"))
            self.assertEqual(cli.read_key(False), "env-credential")

    def test_text_profile_is_optional_and_cannot_supply_another_endpoint(self):
        with patch.dict(os.environ, {"OPENAI_API_BASE_URL": "https://model.example/v1"}, clear=True):
            self.assertIsNone(text_chat_target())
            os.environ["AIDE_TEXT_CHAT_MODEL"] = "openai/small"
            self.assertEqual(text_chat_target(), ModelTarget("https://model.example/v1", "small"))
            for name in ("sk-private", "bad model"):
                os.environ["AIDE_TEXT_CHAT_MODEL"] = name
                with self.assertRaises(RuntimeError):
                    text_chat_target()
                with self.assertRaises(ValueError):
                    cli.text_model_from(argparse.Namespace(endpoint="https://model.example/v1", text_model=name))

    def test_adapter_prefix_matches_the_selected_model(self):
        target = cli.target_from(argparse.Namespace(endpoint="https://gateway.example/v1/", model="openai/chat-model"))
        self.assertEqual(target, ModelTarget("https://gateway.example/v1", "chat-model"))

    def test_explicit_hidden_prompt_does_not_fall_back_to_ambient_key(self):
        with patch.dict(os.environ, OPENAI_API_KEY="ambient"):
            with patch.object(cli.getpass, "getpass", return_value="external-key"):
                self.assertEqual(cli.read_key(True), "external-key")
            with patch.object(cli.getpass, "getpass", side_effect=EOFError):
                with self.assertRaises(ValueError):
                    cli.read_key(True)

    def test_malformed_configuration_does_not_echo_inputs(self):
        for endpoint, model in [
            ("https://name:private@example.com", "ok"), ("http://example.com", "ok"),
            ("https://model.example?token=private", "ok"), ("https://model.example", "sk-private"),
            ("https://model.example", "bad model"), ("https://model.example", "openai/sk-private"),
        ]:
            with self.subTest(endpoint=endpoint), self.assertRaises(ValueError) as error:
                cli.target_from(argparse.Namespace(model=model, endpoint=endpoint))
            self.assertNotIn("private", str(error.exception))
        for key in ["", "one two", "one\nother", "\x00", "非ASCII"]:
            with patch.object(cli.getpass, "getpass", return_value=key), self.assertRaises(ValueError):
                cli.read_key(True)

    def test_explicit_chat_profile_keeps_document_parsing_local_and_telemetry_off(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, AIDE_PARSER_MODE="provider",
                OPENAI_BASE_URL="https://other.example", AIDE_ENABLE_LOCAL_TEST_LOGIN="true",
                OPENAI_LOG="debug", DB_ECHO="true", OPENAI_AGENTS_DISABLE_TRACING="0"):
            root = Path(tmp)
            (root / "ui/dist").mkdir(parents=True)
            (root / "ui/dist/index.html").touch()
            with patch.object(cli, "ROOT", root):
                cli.configure(root / "db", ModelTarget("https://model.example/v1", "synthetic"), "sample")
            for key in ["OPENAI_API_BASE_URL", "OPENAI_BASE_URL"]:
                self.assertEqual(os.environ[key], "https://model.example/v1")
            self.assertEqual(os.environ["AIDE_PARSER_MODE"], "local")
            self.assertEqual(os.environ["DB_ECHO"], "false")
            self.assertEqual(os.environ["AIDE_ENABLE_LOCAL_TEST_LOGIN"], "false")
            self.assertEqual(os.environ["OPENAI_AGENTS_DISABLE_TRACING"], "1")
            self.assertNotIn("OPENAI_LOG", os.environ)
            self.assertEqual(Path(os.environ["SQLITE_PATH"]), root.resolve() / "db/aide.sqlite")

    def test_separate_ui_releases_cannot_expose_the_data_directory(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, clear=False):
            root = Path(tmp)
            bundle = root / "build"
            bundle.mkdir()
            (bundle / "index.html").touch()
            model = ModelTarget("https://model.example/v1", "synthetic")
            cli.configure(root / "db", model, "sample", static=bundle)
            self.assertEqual(Path(os.environ["AIDE_STATIC_DIR"]), bundle.resolve())
            for private in (root, bundle, bundle / "db"):
                with self.assertRaises(ValueError):
                    cli.configure(private, model, "sample", static=bundle)
            (bundle / ".env.local").touch()
            with self.assertRaises(ValueError):
                cli.configure(root / "db", model, "sample", static=bundle)
