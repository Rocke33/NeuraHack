# Deployment & Operations Guide

## Prerequisites
- **Local**: Node.js `>= 22.0.0`, npm `>= 10.0.0` (CPU-only, no GPU or external API keys required).
- **Containerized**: Docker + Docker Compose (`v2` or `docker-compose`).

## Local Production Launch
```bash
cd aquasense/frontend && npm install && npm run build
cd ../backend && npm install && npm run build && npm start
```
The Fastify backend listens on `http://0.0.0.0:4000` and serves the built React SPA directly.

## Docker Compose Launch (with PostgreSQL 16)
```bash
cd aquasense
docker compose up --build
```

## Health & Observability Verification
```bash
curl http://127.0.0.1:4000/health
curl http://127.0.0.1:4000/ready
curl http://127.0.0.1:4000/metrics
```
