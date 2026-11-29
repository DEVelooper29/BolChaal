from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class ApiError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        self.status_code = status_code
        self.message = message
        super().__init__(message)


def supabase_auth_error(exc: Exception) -> bool:
    response = getattr(exc, "response", None)
    codes = {str(getattr(exc, "code", "")), str(getattr(exc, "status_code", "")),
             str(getattr(response, "status_code", ""))}
    if codes & {"401", "403", "PGRST301", "PGRST302", "PGRST303"}:
        return True
    detail = " ".join(str(value) for value in (
        getattr(exc, "message", ""), getattr(exc, "details", ""), str(exc)
    )).casefold()
    return any(marker in detail for marker in (
        "invalid api key", "invalid apikey", "invalid jwt", "jwt expired",
        "invalid token", "invalid signature", "unauthorized", "authentication failed",
        "no api key found", "invalid or expired", "permission denied",
    ))


SUPABASE_AUTH_MESSAGE = (
    "API credentials for SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) "
    "are incorrect or lack permission. Please verify the key and check the backend logs."
)


def _validation_message(exc: RequestValidationError) -> str:
    errors = exc.errors()
    if not errors:
        return "Request validation failed."
    first = errors[0]
    location = ".".join(str(part) for part in first.get("loc", ()) if part != "body")
    message = str(first.get("msg", "Invalid value."))
    return f"{location}: {message}" if location else f"Request body: {message}"


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def handle_api_error(_request: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"error": exc.message})

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(status_code=400, content={"error": _validation_message(exc)})

