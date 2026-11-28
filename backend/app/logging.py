import logging


logger = logging.getLogger("bolchaal.api")


def _fields(values: dict[str, object]) -> str:
    return " ".join(
        f"{key}={value}" for key, value in values.items() if value is not None
    )


def api_log(route: str, event: str, **values: object) -> None:
    suffix = _fields(values)
    logger.info("[api:%s] %s%s", route, event, f" {suffix}" if suffix else "")


def api_error(route: str, event: str, **values: object) -> None:
    suffix = _fields(values)
    logger.error("[api:%s] %s%s", route, event, f" {suffix}" if suffix else "")

