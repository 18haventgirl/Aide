"""Describe a configured model destination without disclosing keys or URL paths."""
from dataclasses import dataclass
import hashlib
import os
import re
from urllib.parse import urlsplit


@dataclass(frozen=True)
class ModelTarget:
    base_url: str
    model: str

    @property
    def origin(self) -> str:
        try:
            parts = urlsplit(self.base_url)
            # Accessing port also rejects invalid input such as ":abc".
            _ = parts.port
            local = parts.hostname in {"127.0.0.1", "::1", "localhost"}
            if (not parts.hostname or parts.username is not None or parts.password is not None
                    or parts.fragment or parts.query or "\\" in self.base_url
                    or any(ch.isspace() for ch in self.base_url)
                    or (parts.scheme != "https" and not (local and parts.scheme == "http"))):
                raise ValueError
        except ValueError:
            raise RuntimeError("A model endpoint requires HTTPS or loopback HTTP, without credentials, query or fragment") from None
        return f"{parts.scheme}://{parts.netloc}"

    @property
    def revision(self) -> str:
        # Public configuration version, not an identity or authentication token.
        return hashlib.sha256(f"{self.base_url}\n{self.model}".encode()).hexdigest()

    def describe(self) -> dict[str, str]:
        return {"origin": self.origin, "model": self.model, "revision": self.revision}


def model_target(*, parser: bool = False) -> ModelTarget:
    url = (os.getenv("MEDICAL_PARSER_BASE_URL") if parser else None) or os.getenv("OPENAI_API_BASE_URL")
    model = (os.getenv("MEDICAL_PARSER_MODEL") if parser else None) or os.getenv("OPENAI_CHAT_MODEL")
    return ModelTarget((url or "https://api.openai.com/v1").rstrip("/"), (model or "gpt-4o").removeprefix("openai/"))


def text_chat_target() -> ModelTarget | None:
    """Optional no-tool chat on the same server-configured origin and client."""
    model = os.getenv("AIDE_TEXT_CHAT_MODEL", "").removeprefix("openai/")
    if not model:
        return None
    if (os.getenv("AIDE_MODEL_ADAPTER", "openai") != "openai"
            or not re.fullmatch(r"[A-Za-z0-9_./:+-]{1,128}", model) or model.lower().startswith("sk-")):
        raise RuntimeError("Set a valid text-only model name with the OpenAI-compatible adapter")
    return ModelTarget(model_target().base_url, model)
