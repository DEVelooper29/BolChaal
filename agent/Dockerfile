FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy
# The agent declares ../backend as a local development dependency.
WORKDIR /app/agent
COPY backend/pyproject.toml /app/backend/pyproject.toml
COPY backend/app /app/backend/app
COPY agent/pyproject.toml agent/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY agent/bolchaal_agent ./bolchaal_agent
RUN uv sync --frozen --no-dev \
    && mkdir -p /data logs
ENV PATH="/app/agent/.venv/bin:$PATH"
EXPOSE 8001
# One worker: the LangGraph checkpoint store uses SQLite.
CMD ["uvicorn", "bolchaal_agent.main:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "1"]
