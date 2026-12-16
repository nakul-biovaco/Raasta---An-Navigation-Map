# RaastaAI India — Step 7 Audit & Routing Provider Evaluation

## Phase 1 — Existing Codebase Audit (Steps 1–6)

1. **Frontend & Map Architecture (`src/`)**
   - Stack: Vite 8, React 19, TypeScript 7 (`erasableSyntaxOnly: true`, `verbatimModuleSyntax: true`), MapLibre GL JS (`^6.22.0`).
   - Single-map lifecycle lives in `src/hooks/useMapLibreMap.ts` (`mapRef`, `isStyleReady`, `styleRevision`, `selectStyle`, `actions`), mounted once in `src/App.tsx` and rendered by `src/components/map/IndiaMap.tsx`.
   - Step 3 layers and style-restoration anchors live in `src/hooks/useMapLayers.ts` and `src/config/mapLayers.ts` (`findLabelAnchorLayerId`).
   - Step 4 GPS lives in `src/hooks/useLocationTracking.ts` (`LocationMarker`, `AccuracyCircle`).
   - Step 5 India place search & pin selection use MapTiler Geocoding behind `src/services/geocoding/geocodingService.ts`, keeping `origin` and `destination` (`SelectedLocation | null`) in `src/App.tsx`, rendered by `src/components/map/LocationMarkers.tsx` and controlled via `src/components/planner/RoutePlanner.tsx` (where **Find Routes** is currently disabled).
   - Step 6 typed backend client lives in `src/services/api/apiClient.ts` (`VITE_API_BASE_URL`, default `http://localhost:4000/api/v1`) and `src/services/api/raastaApi.ts`.

2. **Backend Architecture (`apps/api/` & `packages/shared-types/`)**
   - Stack: NestJS 11, TypeScript 5.8, global prefix `/api/v1`, strict `ValidationPipe`, Swagger at `/api/docs`, standardized `{ success, data, error, meta }` JSON envelope via `ResponseEnvelopeInterceptor` and `AllExceptionsFilter`.
   - Infrastructure foundations: PostgreSQL/PostGIS TypeORM migration and Redis health checks in `HealthModule` (gracefully degraded when local Docker/DB/Redis are offline).
   - Routing abstractions already exist in `apps/api/src/providers/routing/`:
     - `RoutingProvider` interface (`getProviderName`, `isConfigured`, `getCapabilities`, `calculateRoute`)
     - `RoutingProviderRegistry` (`here`, `graphhopper`, `valhalla`, configurable primary + fallback chain)
     - `HereRoutingProvider`, `GraphHopperRoutingProvider`, `ValhallaRoutingProvider` (Step 6 skeletons throwing `ProviderNotConfiguredException`).
   - Environment audit: `.env.local` contains only public `VITE_MAPTILER_API_KEY`. No server-side `HERE_API_KEY`, `GRAPHHOPPER_API_KEY`, or `VALHALLA_BASE_URL` is configured locally yet.

---

## Phase 2 — Routing Provider Comparison (Verified Official Docs)

| Criterion | HERE Routing API v8 | GraphHopper Directions API | Valhalla (Self-Hosted / FOSSGIS) |
| :--- | :--- | :--- | :--- |
| **Endpoint & Method** | `GET / POST https://router.hereapi.com/v8/routes` | `GET / POST https://graphhopper.com/api/1/route` | `POST {VALHALLA_BASE_URL}/route` |
| **India Road Coverage** | Commercial grade: NH/SH highways, expressways, bridges, turn restrictions, Indian toll plazas | Strong OSM-based road coverage across Indian cities and highways | Strong OSM-based road coverage; routing quality tracks deployed OSM extract |
| **Car & Commercial Support** | `car`, `truck`, `bus`, `privateBus`, `taxi`, `bicycle` (no dedicated light-commercial `van` mode distinct from `car`/`truck`) | Managed commercial plans include `car`, `bike`, `foot`, `truck`, `scooter`; standard free-tier profiles focus on `car`, `bike`, `foot` | `auto` (car), `motorcycle`, `truck`, `bus`, `bicycle` (no distinct `van` mode) |
| **Motorcycle Support** | Documented via `transportMode=scooter` + `scooter[allowHighway]=true` (per HERE v8 Two-Wheeler docs; default `scooter` avoids highways and caps speed at 60 km/h) | Not included on standard free-tier hosted matrix; gated to paid plans/custom profiles — must NOT silently fall back to `car` | Native `costing: "motorcycle"` |
| **Route Geometry** | Flexible Polyline (`[lat, lng]` varint with precision header; convert to GeoJSON `[lng, lat]`) | Encoded polyline5 (`[lat, lng]`) OR direct GeoJSON `[lng, lat]` with `points_encoded=false` | `polyline6` (`1e-6` scaled `[lat, lng]`; convert to GeoJSON `[lng, lat]`) |
| **Distance / Duration / Instructions** | `summary.length` (m), `summary.duration` / `baseDuration` (s), `actions` (`instruction`, `length`, `duration`, `offset`) when `return=polyline,summary,actions,instructions` | `paths[0].distance` (m), `paths[0].time` (ms -> convert `/ 1000` to s), `paths[0].instructions` | `trip.summary.length` (**km** -> convert `* 1000` to m), `trip.summary.time` (s), `trip.legs[].maneuvers` |
| **Toll Info** | Supported via `return=tolls` & India toll systems (deferred from Step 7 scope except returning genuine data only if present) | Limited / commercial add-on | Toll flags (`toll`) on edges; no full Indian FASTag tariff calculation by default |
| **Auth & Limits** | Server-side `apiKey` (never expose in `VITE_*`); HERE Base Plan offers ~30,000 standard transactions/month; HTTP `429` rate limits | Server-side `key`; Free tier ~500 credits/day, strict profile & RPM limits; HTTP `429` | No API key if self-hosted; public FOSSGIS demo instances are NOT licensed/SLA-backed for production use |
| **Licensing & Caching** | Commercial terms require HERE attribution and prohibit unauthorized tile/route hoarding | Must display GraphHopper attribution; caching subject to license terms | MIT license; requires provisioning OSM India PBF (~1.8 GB) + tile server ops |

### Primary Provider Selection: **HERE Routing API v8**

1. **Best commercial readiness for India**: Accurate NH/SH expressway classification, flyovers, turn bans, one-ways, and major/small-town connectivity across India.
2. **Genuine multi-modal support within Step 7 bounds**: Supports `car`, `motorcycle` (explicitly documented `scooter` with `scooter[allowHighway]=true` surfaced with transparent metadata warning), `truck`, `bus`, and `bicycle` without fabricating unsupported profiles (`van` is rejected honestly as unsupported).
3. **Clear production path**: Free Base Plan (~30,000 transactions/month) lets us run real road routing with a single `HERE_API_KEY` on the backend while keeping **Valhalla** (for future self-hosted cost control / offline PBF) and **GraphHopper** implemented cleanly behind `RoutingProvider` and `RoutingProviderRegistry`.

> Note on testing without credentials: When `HERE_API_KEY`, `GRAPHHOPPER_API_KEY`, and `VALHALLA_BASE_URL` are unset, the backend returns an explicit `501 PROVIDER_NOT_CONFIGURED` error rather than simulating fake routes.
