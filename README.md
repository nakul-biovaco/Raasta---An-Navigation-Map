# RaastaAI India

AI-assisted navigation and road-intelligence platform built across controlled engineering steps.

## Repository Structure

To preserve the working root Vite application cleanly (Steps 01–05) without breaking existing scripts or editor configs, the frontend stays at the repository root while backend and shared packages live alongside it:

- `src/` — Existing React + Vite + TypeScript frontend (MapLibre GL JS, 2D/3D studio, browser GPS tracking, India geocoding & source/destination selection, typed backend API client in `src/services/api/`).
- `apps/api/` — NestJS 11 modular monolith REST API (`/api/v1`, Swagger `/api/docs`), TypeORM + PostgreSQL/PostGIS foundation, Redis client, routing provider registry (HERE / GraphHopper / Valhalla skeletons), geocoding proxy foundation, and vehicle profile schemas.
- `packages/shared-types/` — Pure TypeScript shared domain contracts (`@raasta/shared-types`) imported by both `apps/api` and `src/`.
- `infrastructure/docker/` & `docker-compose.yml` — PostgreSQL + PostGIS (`postgis/postgis:16-3.4-alpine`) and Redis (`redis:7-alpine`) services.

## Local Setup

1. **Copy environment template**:
   - Frontend: copy `.env.example` values into `.env.local` (`VITE_MAPTILER_API_KEY`, `VITE_API_BASE_URL`).
   - Backend: copy `.env.example` to `apps/api/.env` (or `.env`) and configure PostgreSQL, Redis, and server-only keys. Never commit `.env` or `.env.local`.

2. **Start PostgreSQL + PostGIS and Redis (via Docker Compose)**:
   ```bash
   docker compose up -d
   ```

3. **Install backend dependencies & run migrations**:
   ```bash
   cd apps/api
   npm install
   npm run migration:run
   npm run start:dev
   ```

4. **Run the frontend**:
   ```bash
   npm install
   npm run dev
   ```

5. **Inspect API Endpoints & Swagger**:
   - API base URL: `http://localhost:4000/api/v1`
   - Swagger docs: `http://localhost:4000/api/docs`
   - Liveness: `GET /api/v1/health`
   - Dependency readiness: `GET /api/v1/health/ready`
   - Routing providers: `GET /api/v1/routing/providers`
   - Vehicle profiles: `GET /api/v1/vehicles/profiles`
   - Geocoding readiness: `GET /api/v1/geocoding/status`
   - Maps catalog: `GET /api/v1/maps/providers`
