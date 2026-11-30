# VoltGrid Delhi — EV Charging Station Finder & Unified CPO Platform

A full-stack EV Charging Station Finder & Operator Platform built from the SRS v1.0 specification and powered by 202 Delhi EV charging stations (`data/ev_stations.csv`).

## Local Development

```bash
pip install -r requirements.txt
python server.py
```

Open `http://127.0.0.1:8080/`.

## Environment Variables

Copy `.env.example` to `.env` (or configure in your hosting dashboard):

- `HOST` — Bind address (default: `0.0.0.0`)
- `PORT` — Listening port (default: `8080`, set automatically by Render/Railway/Heroku)
- `OPERATOR_EMAIL` — Admin-provisioned operator login email (default: `ops.admin@voltgrid.in`)
- `OPERATOR_PASSWORD` — Admin-provisioned operator password (change in production!)
- `ALLOWED_ORIGINS` — Comma-separated CORS origins (default: `*`)

## Hosting Options

### 1. Render (1-Click via `render.yaml`)
Push this folder to a GitHub repository, connect it in Render as a **Blueprint** (or **Web Service**), set `OPERATOR_PASSWORD`, and deploy. Health checks use `/health`.

### 2. Railway / Heroku (`Procfile`)
Push to GitHub and deploy directly; `Procfile` runs:
```
web: uvicorn server:app --host 0.0.0.0 --port ${PORT:-8080}
```

### 3. Docker / Fly.io / Cloud Run (`Dockerfile`)
```bash
docker build -t voltgrid-delhi .
docker run -p 8080:8080 -e OPERATOR_PASSWORD="YourStrongPassword" voltgrid-delhi
```

## Health Check
- `GET /health` returns `{"status": "ok", "stations": 202, "lastSyncMs": ...}`.
