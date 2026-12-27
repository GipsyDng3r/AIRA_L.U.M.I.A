"""Observabilité facultative (Langfuse). Seules des métadonnées sont transmises, jamais un contenu."""

from typing import Any

from app.core.config import get_settings
from app.core.logging import error_info, log

_client: Any = None


def _langfuse() -> Any:
    global _client
    s = get_settings()
    if _client is None and s.langfuse_public_key and s.langfuse_secret_key:
        from langfuse import Langfuse

        _client = Langfuse(
            public_key=s.langfuse_public_key.get_secret_value(),
            secret_key=s.langfuse_secret_key.get_secret_value(),
            base_url=s.langfuse_base_url,
            environment=s.environment,
        )
    return _client


def record_generation(
    *, model: str, agent: str, task: str, input_tokens: int, output_tokens: int, cost_usd: float,
    cost_status: str, latency_ms: int | None, success: bool,
) -> None:  # fmt: skip
    """La signature n'accepte volontairement ni prompt ni réponse."""
    client = _langfuse()
    if client is None:
        return
    try:
        with client.start_as_current_observation(
            name=f"nexus.{agent}", as_type="generation", model=model,
            usage_details={"input": input_tokens, "output": output_tokens},
            cost_details={"total": cost_usd},
            metadata={"task": task, "cost_status": cost_status, "latency_ms": latency_ms, "success": success},
        ):  # fmt: skip
            pass
    except Exception as exc:
        log.warning("langfuse_indisponible", **error_info(exc))


def flush() -> None:
    if _client is not None:
        _client.flush()
