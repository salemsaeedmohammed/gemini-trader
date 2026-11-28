# Deploying 24/7 on Ubuntu VPS (Hostinger Docker Manager)

This app runs as a single Node.js 20 container serving both the Express trading engine/API and the built React frontend on port `3000` (mapped to host port `3200` in `docker-compose.yaml`).

## 1. Required Environment Variables

Set these in Hostinger Docker Manager's **Environment Variables** section (or in a `.env` file next to `docker-compose.yaml` on your VPS):

- `GEMINI_API_KEY` — Your Google Gemini API key.
- `DASHBOARD_PASSWORD` — **Required in production.** Protects the entire dashboard and all `/api/*` routes with HTTP Basic Auth (`username: admin`). If omitted in production, the server refuses to start.
- `TZ` — Already defaults to `Asia/Dubai` in `docker-compose.yaml`.
- `GIT_CONTEXT` *(optional, for private GitHub repos)* — Override only if the repo is private, e.g.:
  `https://<GITHUB_PAT>@github.com/salemsaeedmohammed/gemini-trader.git#main`

## 2. Deploy via Hostinger Docker Manager

1. Push the repository (including `Dockerfile`, `docker-compose.yaml`, `package-lock.json`, and `data/portfolio_state.json`) to GitHub (`main` branch).
2. In **Hostinger VPS -> Docker Manager -> Create Project from Compose**, paste the contents of `docker-compose.yaml`.
3. Add `GEMINI_API_KEY` and `DASHBOARD_PASSWORD` (and `GIT_CONTEXT` if private) in the environment variables form.
4. Click **Deploy**.
5. Access the dashboard at `http://<YOUR_VPS_IP>:3200` (or behind Nginx/Caddy HTTPS reverse proxy) and sign in with:
   - Username: `admin`
   - Password: `<your DASHBOARD_PASSWORD>`

## 3. Manual Ubuntu VPS CLI Deploy (Alternative)

```bash
git clone https://github.com/salemsaeedmohammed/gemini-trader.git
cd gemini-trader
cp .env.example .env
# Edit .env and set GEMINI_API_KEY and DASHBOARD_PASSWORD
docker compose up -d --build
```

## 4. Persistent Data & Initial State

- All persistent state (`portfolio_state.json`, trade journal, 12 live experiments, market caches, and walk-forward optimizer results) lives in `/app/data`, backed by the named volume `gemini_trader_data`.
- On **first boot with an empty volume**, the server copies `data/portfolio_state.json` (and cache files) from the repository into `/app/data` automatically, carrying over the `$9,977.37` fund, journal, and experiments.
- On subsequent restarts and redeploys, the existing volume data is preserved and never overwritten.

## 5. Health Check & Operations

- Public health endpoint (returns only `{ "status": "ok", "timestamp": "..." }`): `GET /api/health`
- View logs: `docker compose logs -f gemini-trader`
- Update & redeploy from GitHub without losing data: `docker compose build --no-cache && docker compose up -d`
