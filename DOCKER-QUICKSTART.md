# BolChaal Docker quick start

Install and start Docker Desktop or Docker Engine with Compose v2. Run:

```sh
git clone https://github.com/DEVelooper29/BolChaal.git
cd BolChaal
docker compose up --build -d
```

Open http://localhost:3000. No environment files are required for this default mode. The frontend uses the hosted Render backend and agent; internet access and working hosted services are required. Render may cold-start. Simulation is enabled. The frontend is bound to loopback by default; mobile/LAN testing requires a port binding change and HTTPS for microphone/geolocation.

Stop with `docker compose down`. View logs with `docker compose logs -f`.

## Full local development

Configure `backend/.env` and `agent/.env` with your own credentials and use:

```sh
docker compose -f docker-compose.local.yml up --build -d
```

Ollama fallback connects to the host on port 11434; install and configure Ollama separately if needed. Agent SQLite checkpoints persist in a named volume.

Stop the local stack with `docker compose -f docker-compose.local.yml down` before switching modes.
