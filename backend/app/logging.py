import logging
from contextvars import ContextVar
from logging.handlers import RotatingFileHandler
from pathlib import Path


logger = logging.getLogger("uvicorn.error").getChild("bolchaal.api")
request_id = ContextVar("backend_request_id", default=None)


def configure_file_logging(path: str, level: str = "DEBUG") -> Path:
    """Append detailed API logs to a readable text file as they are emitted."""
    target = Path(path).expanduser().resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    root = logging.getLogger("uvicorn.error")
    marker = str(target).casefold()
    file_level = getattr(logging, level.upper(), logging.DEBUG)
    if not any(getattr(handler, "_bolchaal_file", "") == marker for handler in root.handlers):
        handler = RotatingFileHandler(
            target, maxBytes=10 * 1024 * 1024, backupCount=3, encoding="utf-8"
        )
        handler._bolchaal_file = marker  # type: ignore[attr-defined]
        handler.setLevel(file_level)
        handler.setFormatter(logging.Formatter(
            "%(asctime)s %(levelname)s %(name)s %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        ))
        root.addHandler(handler)
    root.setLevel(min(root.level or logging.INFO, file_level))
    return target


def _fields(values: dict[str, object]) -> str:
    return " ".join(
        f"{key}={value}" for key, value in values.items() if value is not None
    )


def api_log(route: str, event: str, **values: object) -> None:
    suffix = _fields({"trace": request_id.get(), **values})
    logger.info("[api:%s] %s%s", route, event, f" {suffix}" if suffix else "")


def api_error(route: str, event: str, **values: object) -> None:
    suffix = _fields({"trace": request_id.get(), **values})
    logger.error("[api:%s] %s%s", route, event, f" {suffix}" if suffix else "")

