-- Initialized automatically on first fresh PostGIS container boot.
-- TypeORM migration 1765800000000-EnablePostgis also ensures idempotent setup.
CREATE EXTENSION IF NOT EXISTS postgis;
