import logging
from logging.handlers import RotatingFileHandler
from pathlib import Path


def configure_file_logging(path: str, level: str = "DEBUG") -> Path:
    """Append detailed agent, model, graph and tool logs to a text file."""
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
