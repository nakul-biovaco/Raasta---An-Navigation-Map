import 'reflect-metadata'
import assert from 'node:assert/strict'
import http from 'node:http'
import { after, before, describe, it } from 'node:test'
import { ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { AppModule } from '../dist/apps/api/src/app.module.js'
import {
  buildGraphHopperRouteUrl,
  normalizeGraphHopperRouteResponse,
} from '../dist/apps/api/src/providers/routing/graphhopper-routing.provider.js'
import {
  buildHereRouteRequestUrl,
  normalizeHereRouteResponse,
} from '../dist/apps/api/src/providers/routing/here-routing.provider.js'
import { fetchRoutingJson } from '../dist/apps/api/src/providers/routing/http-routing-client.js'
import {
  decodeEncodedPolyline,
  decodeHereFlexiblePolyline,
  mergeLineStringCoordinates,
} from '../dist/apps/api/src/providers/routing/polyline-decoder.js'
import { normalizeValhallaRouteResponse } from '../dist/apps/api/src/providers/routing/valhalla-routing.provider.js'

// Test-only HERE flexible polyline encoder for generating realistic corridor fixtures
const FLEX_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function encodeUnsignedVarint(value) {
  let v = BigInt(value)
  let out = ''
  while (v > 0x1fn) {
    const idx = Number((v & 0x1fn) | 0x20n)
    out += FLEX_ALPHABET[idx]
    v >>= 5n
  }
  out += FLEX_ALPHABET[Number(v)]
  return out
}

function toZigZag(signedVal) {
  const n = BigInt(signedVal)
  return n < 0n ? (~n << 1n) | 1n : n << 1n
}

function encodeHereFlexForTest(lngLatCoords, precision = 5) {
  const factor = 10 ** precision
  let out = encodeUnsignedVarint(1) // version 1
  out += encodeUnsignedVarint(precision) // thirdDim = 0
  let lastLat = 0n
  let lastLng = 0n
  for (const [lng, lat] of lngLatCoords) {
    const qLat = BigInt(Math.round(lat * factor))
    const qLng = BigInt(Math.round(lng * factor))
    out += encodeUnsignedVarint(toZigZag(qLat - lastLat))
    out += encodeUnsignedVarint(toZigZag(qLng - lastLng))
    lastLat = qLat
    lastLng = qLng
  }
  return out
}

function encodeStandardPolylineForTest(lngLatCoords, precision = 6) {
  const factor = 10 ** precision
  let out = ''
  let prevLat = 0
  let prevLng = 0
  const writeSigned = (val) => {
    let s = val < 0 ? ~(val << 1) : val << 1
    while (s >= 0x20) {
      out += String.fromCharCode((0x20 | (s & 0x1f)) + 63)
      s >>= 5
    }
    out += String.fromCharCode(s + 63)
  }
  for (const [lng, lat] of lngLatCoords) {
    const qLat = Math.round(lat * factor)
    const qLng = Math.round(lng * factor)
    writeSigned(qLat - prevLat)
    writeSigned(qLng - prevLng)
    prevLat = qLat
    prevLng = qLng
  }
  return out
}

describe('Step 7 — Polyline Decoders & Coordinate Ordering ([lng, lat])', () => {
  it('decodes official HERE flexpolyline spec vector with strict GeoJSON [lng, lat] order', () => {
    // Official HERE @here/flexpolyline README test vector
    // Represents: (50.10228, 8.69821), (50.10201, 8.69567), (50.10063, 8.6915), (50.09878, 8.68752)
    const decoded = decodeHereFlexiblePolyline('BFoz5xJ67i1B1B7PzIhaxL7Y')
    assert.equal(decoded.length, 4)
    assert.ok(Math.abs(decoded[0][0] - 8.69821) < 1e-5)
    assert.ok(Math.abs(decoded[0][1] - 50.10228) < 1e-5)
    assert.ok(Math.abs(decoded[3][0] - 8.68752) < 1e-5)
    assert.ok(Math.abs(decoded[3][1] - 50.09878) < 1e-5)
  })

  it('round-trips multi-point Indian corridor coordinates through HERE flexible polyline', () => {
    const indiaWaypoints = [
      [79.0882, 21.1458], // Nagpur
      [77.7523, 20.932], // Amravati
      [75.3433, 19.8762], // Chhatrapati Sambhajinagar
      [72.8777, 19.076], // Mumbai
    ]
    const encoded = encodeHereFlexForTest(indiaWaypoints, 5)
    const decoded = decodeHereFlexiblePolyline(encoded)
    assert.equal(decoded.length, 4)
    for (let i = 0; i < indiaWaypoints.length; i += 1) {
      assert.ok(Math.abs(decoded[i][0] - indiaWaypoints[i][0]) < 1e-4)
      assert.ok(Math.abs(decoded[i][1] - indiaWaypoints[i][1]) < 1e-4)
    }
  })

  it('decodes 3D HERE flexible polyline (thirdDim != 0) cleanly to 2D [lng, lat] and rejects malformed strings', () => {
    // Construct 3D HERE flexpolyline with precision=5, thirdDim=3 (altitude), zPrecision=2
    const header3d = 5 | (3 << 4) | (2 << 7)
    let encoded3d = encodeUnsignedVarint(1) + encodeUnsignedVarint(header3d)
    const pts3d = [
      [79.0882, 21.1458, 310],
      [79.092, 21.1501, 315],
    ]
    let pLat = 0n
    let pLng = 0n
    let pZ = 0n
    for (const [lng, lat, z] of pts3d) {
      const qLat = BigInt(Math.round(lat * 1e5))
      const qLng = BigInt(Math.round(lng * 1e5))
      const qZ = BigInt(Math.round(z * 1e2))
      encoded3d += encodeUnsignedVarint(toZigZag(qLat - pLat))
      encoded3d += encodeUnsignedVarint(toZigZag(qLng - pLng))
      encoded3d += encodeUnsignedVarint(toZigZag(qZ - pZ))
      pLat = qLat
      pLng = qLng
      pZ = qZ
    }
    const decoded3d = decodeHereFlexiblePolyline(encoded3d)
    assert.equal(decoded3d.length, 2)
    assert.ok(Math.abs(decoded3d[0][0] - 79.0882) < 1e-4)
    assert.ok(Math.abs(decoded3d[1][1] - 21.1501) < 1e-4)

    assert.throws(
      () => decodeHereFlexiblePolyline(''),
      /Empty HERE flexible polyline/,
    )
    assert.throws(
      () => decodeHereFlexiblePolyline('@@@'),
      /Malformed HERE flexible polyline/,
    )
  })

  it('decodes Valhalla polyline6 & deduplicates multi-section seams', () => {
    const coords = [
      [73.8567, 18.5204], // Pune
      [73.3854, 18.7557], // Lonavala
      [72.8777, 19.076], // Mumbai
    ]
    const encoded = encodeStandardPolylineForTest(coords, 6)
    const decoded = decodeEncodedPolyline(encoded, 6)
    assert.equal(decoded.length, 3)
    assert.ok(Math.abs(decoded[0][0] - 73.8567) < 1e-5)
    assert.ok(Math.abs(decoded[0][1] - 18.5204) < 1e-5)

    const merged = mergeLineStringCoordinates([
      decoded.slice(0, 2),
      decoded.slice(1, 3),
    ])
    assert.equal(merged.length, 3)
  })
})

describe('Step 7 — Provider Query Builders & Strict Response Normalizers', () => {
  const sampleRequest = {
    origin: { coordinate: [79.0882, 21.1458], name: 'Nagpur' },
    destination: { coordinate: [73.8567, 18.5204], name: 'Pune' },
    vehicleCategory: 'motorcycle',
  }

  it('builds HERE URL with [lat,lng] order and documented scooter+highway mapping for motorcycles', () => {
    const rawUrl = buildHereRouteRequestUrl(
      'https://router.hereapi.com/v8/routes',
      'TEST_SECRET_KEY_VALUE',
      sampleRequest,
    )
    const parsed = new URL(rawUrl)
    assert.equal(parsed.searchParams.get('origin'), '21.1458,79.0882')
    assert.equal(parsed.searchParams.get('destination'), '18.5204,73.8567')
    assert.equal(parsed.searchParams.get('transportMode'), 'scooter')
    assert.equal(parsed.searchParams.get('scooter[allowHighway]'), 'true')
    assert.equal(
      parsed.searchParams.get('return'),
      'polyline,summary,actions,instructions',
    )
  })

  it('rejects unsupported vehicle profiles instead of falling back silently', () => {
    assert.throws(
      () =>
        buildHereRouteRequestUrl('https://router.hereapi.com/v8/routes', 'k', {
          ...sampleRequest,
          vehicleCategory: 'van',
        }),
      (err) => err?.response?.code === 'UNSUPPORTED_VEHICLE_PROFILE',
    )
  })

  it('normalizes HERE v8 payload without fabricating tolls, confidence, or instructions', () => {
    const poly = encodeHereFlexForTest([
      [79.0882, 21.1458],
      [76.0, 19.9],
      [73.8567, 18.5204],
    ])
    const normalized = normalizeHereRouteResponse(
      {
        routes: [
          {
            id: 'route-abc',
            sections: [
              {
                polyline: poly,
                summary: { length: 710500, duration: 43200, baseDuration: 42000 },
                actions: [
                  {
                    action: 'depart',
                    instruction: 'Head west on Wardha Rd',
                    length: 1200,
                    duration: 120,
                    offset: 0,
                  },
                ],
              },
            ],
          },
        ],
      },
      sampleRequest,
    )

    assert.equal(normalized.provider, 'here')
    assert.equal(normalized.geometry.type, 'LineString')
    assert.equal(normalized.geometry.coordinates.length, 3)
    assert.equal(normalized.distanceMeters, 710500)
    assert.equal(normalized.durationSeconds, 43200)
    assert.equal(normalized.estimatedArrival, null)
    assert.equal(normalized.tollInfo, null)
    assert.equal(normalized.metadata.confidence, null)
    assert.equal(normalized.metadata.source, 'HERE Routing API v8')
    assert.equal(normalized.metadata.durationIsTrafficAdjusted, true)
    assert.equal(normalized.instructions.length, 1)
    assert.ok(
      normalized.warnings.some(
        (w) => w.code === 'HERE_MOTORCYCLE_SCOOTER_MODE',
      ),
    )
  })

  it('normalizes GraphHopper GeoJSON & Valhalla polyline6 (km -> meters)', () => {
    const ghUrl = buildGraphHopperRouteUrl(
      'https://graphhopper.com/api/1',
      'k',
      {
        ...sampleRequest,
        vehicleCategory: 'car',
      },
    )
    assert.equal(new URL(ghUrl).searchParams.get('profile'), 'car')

    const ghNorm = normalizeGraphHopperRouteResponse({
      paths: [
        {
          distance: 148200.4,
          time: 9540000, // ms
          points_encoded: false,
          points: {
            type: 'LineString',
            coordinates: [
              [73.8567, 18.5204],
              [72.8777, 19.076],
            ],
          },
          instructions: [],
        },
      ],
    })
    assert.equal(ghNorm.distanceMeters, 148200)
    assert.equal(ghNorm.durationSeconds, 9540)
    assert.equal(ghNorm.tollInfo, null)

    const valhallaShape = encodeStandardPolylineForTest(
      [
        [79.0882, 21.1458],
        [78.95, 21.02],
        [72.8777, 19.076],
      ],
      6,
    )
    const valNorm = normalizeValhallaRouteResponse({
      trip: {
        summary: { length: 825.4, time: 50400 },
        legs: [{ shape: valhallaShape, maneuvers: [] }],
      },
    })
    assert.equal(valNorm.distanceMeters, 825400)
    assert.equal(valNorm.durationSeconds, 50400)
  })
})

describe('Step 7 — HTTP Timeout & Error Sanitization', () => {
  it('throws ROUTING_PROVIDER_TIMEOUT without exposing secrets when upstream stalls', async () => {
    const slowServer = http.createServer((_req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end('{}')
      }, 400)
    })

    await new Promise((resolve) => slowServer.listen(0, '127.0.0.1', resolve))
    const addr = slowServer.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0

    try {
      await assert.rejects(
        () =>
          fetchRoutingJson({
            provider: 'here',
            url: `http://127.0.0.1:${port}/v8/routes?apiKey=SUPER_SECRET_KEY`,
            timeoutMs: 60,
          }),
        (err) => {
          const payload = err?.getResponse?.()
          assert.equal(payload?.code, 'ROUTING_PROVIDER_TIMEOUT')
          assert.ok(!JSON.stringify(payload).includes('SUPER_SECRET_KEY'))
          return true
        },
      )
    } finally {
      slowServer.close()
    }
  })
})

describe('Step 7 — NestJS API Integration Tests (Unconfigured Keys & Stubbed Upstream Contract)', () => {
  let stubServer
  let stubPort = 0
  let stubBehavior = 'normal'
  let capturedUpstreamQueries = []
  let app
  let apiUrl = ''

  const SECRET_SENTINEL = 'DO_NOT_LEAK_TEST_HERE_SECRET'

  before(async () => {
    stubServer = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      capturedUpstreamQueries.push(reqUrl)

      if (stubBehavior === 'timeout') {
        setTimeout(() => {
          res.writeHead(200)
          res.end('{}')
        }, 15_000).unref()
        return
      }

      if (stubBehavior === 'rate_limit') {
        res.writeHead(429, {
          'Content-Type': 'application/json',
          'Retry-After': '5',
        })
        res.end(JSON.stringify({ title: 'Rate limit exceeded' }))
        return
      }

      if (stubBehavior === 'malformed') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end('NOT_VALID_JSON{{{')
        return
      }

      if (stubBehavior === 'no_route') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            routes: [],
            notices: [
              {
                code: 'noRouteFound',
                severity: 'critical',
                title: 'No route could be found between the selected points.',
              },
            ],
          }),
        )
        return
      }

      // Compute realistic non-straight multi-waypoint curve along requested corridor
      const [oLat, oLng] = (reqUrl.searchParams.get('origin') || '0,0')
        .split(',')
        .map(Number)
      const [dLat, dLng] = (reqUrl.searchParams.get('destination') || '0,0')
        .split(',')
        .map(Number)
      const midLat = (oLat + dLat) / 2 + 0.08
      const midLng = (oLng + dLng) / 2 - 0.06
      const polyline = encodeHereFlexForTest(
        [
          [oLng, oLat],
          [midLng, midLat],
          [dLng, dLat],
        ],
        5,
      )

      const approxMeters = Math.max(
        1800,
        Math.round(
          Math.hypot((dLat - oLat) * 111_000, (dLng - oLng) * 102_000) * 1.24,
        ),
      )
      const approxSeconds = Math.max(240, Math.round(approxMeters / 16))

      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          routes: [
            {
              id: 'stub-india-road-route',
              sections: [
                {
                  polyline,
                  summary: {
                    length: approxMeters,
                    duration: approxSeconds,
                    baseDuration: approxSeconds,
                  },
                  actions: [],
                },
              ],
            },
          ],
        }),
      )
    })

    await new Promise((resolve) => stubServer.listen(0, '127.0.0.1', resolve))
    const addr = stubServer.address()
    stubPort = typeof addr === 'object' && addr ? addr.port : 0

    process.env.NODE_ENV = 'test'
    process.env.ROUTING_PRIMARY_PROVIDER = 'here'
    process.env.ROUTING_FALLBACK_ORDER = 'here,graphhopper,valhalla'
    process.env.HERE_API_KEY = SECRET_SENTINEL
    process.env.HERE_ROUTING_BASE_URL = `http://127.0.0.1:${stubPort}/v8/routes`
    process.env.GRAPHHOPPER_API_KEY = ''
    process.env.VALHALLA_BASE_URL = ''

    app = await NestFactory.create(AppModule, { logger: false })
    app.setGlobalPrefix('api/v1')
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    )
    await app.listen(0, '127.0.0.1')
    const url = await app.getUrl()
    apiUrl = `${url}/api/v1`
  })

  after(async () => {
    await app?.close()
    stubServer?.close()
  })

  it('rejects requests cleanly with 501 PROVIDER_NOT_CONFIGURED when HERE_API_KEY is missing', async () => {
    const prevHere = process.env.HERE_API_KEY
    process.env.HERE_API_KEY = ''

    const unconfiguredApp = await NestFactory.create(AppModule, {
      logger: false,
    })
    unconfiguredApp.setGlobalPrefix('api/v1')
    unconfiguredApp.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    )

    try {
      await unconfiguredApp.listen(0, '127.0.0.1')
      const base = `${await unconfiguredApp.getUrl()}/api/v1`

      const res = await fetch(`${base}/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: { latitude: 21.1458, longitude: 79.0882 },
          destination: { latitude: 19.076, longitude: 72.8777 },
          vehicle: { type: 'car' },
        }),
      })
      const json = await res.json()
      assert.equal(res.status, 501)
      assert.equal(json.success, false)
      assert.equal(json.error.code, 'PROVIDER_NOT_CONFIGURED')
    } finally {
      await unconfiguredApp.close()
      process.env.HERE_API_KEY = prevHere
    }
  })

  it('calculates normalized India corridors via POST /api/v1/routes without leaking API keys', async () => {
    stubBehavior = 'normal'
    capturedUpstreamQueries = []

    const corridors = [
      {
        name: 'Nagpur -> Mumbai',
        origin: { latitude: 21.1458, longitude: 79.0882 },
        destination: { latitude: 19.076, longitude: 72.8777 },
        vehicle: { type: 'car' },
      },
      {
        name: 'Nagpur -> Pune',
        origin: { latitude: 21.1458, longitude: 79.0882 },
        destination: { latitude: 18.5204, longitude: 73.8567 },
        vehicle: { type: 'car' },
      },
      {
        name: 'Pune -> Mumbai (Motorcycle)',
        origin: { latitude: 18.5204, longitude: 73.8567 },
        destination: { latitude: 19.076, longitude: 72.8777 },
        vehicle: { type: 'motorcycle' },
      },
      {
        name: 'Short intra-city Nagpur (Sitabuldi -> MIHAN)',
        origin: { latitude: 21.1422, longitude: 79.0806 },
        destination: { latitude: 21.0558, longitude: 79.0489 },
        vehicle: { type: 'car' },
      },
      {
        name: 'Smaller Indian towns (Dhamangaon Railway -> Wardha)',
        origin: { latitude: 20.7852, longitude: 78.1419 },
        destination: { latitude: 20.7453, longitude: 78.6022 },
        vehicle: { type: 'car' },
      },
    ]

    for (const corridor of corridors) {
      const res = await fetch(`${apiUrl}/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: corridor.origin,
          destination: corridor.destination,
          vehicle: corridor.vehicle,
        }),
      })
      const json = await res.json()
      assert.equal(res.status, 200, `${corridor.name} should return HTTP 200`)
      assert.equal(json.success, true)
      assert.equal(json.data.provider, 'here')
      assert.equal(json.data.geometry.type, 'LineString')
      assert.ok(json.data.geometry.coordinates.length >= 3)
      // Verify GeoJSON [lng, lat] order explicitly!
      const [firstLng, firstLat] = json.data.geometry.coordinates[0]
      assert.ok(firstLng >= 68 && firstLng <= 98, 'first element must be India longitude')
      assert.ok(firstLat >= 6 && firstLat <= 38, 'second element must be India latitude')
      assert.ok(json.data.distanceMeters > 1000)
      assert.ok(json.data.durationSeconds > 60)
      assert.equal(json.data.tollInfo, null)
      assert.equal(json.data.metadata.confidence, null)
      assert.ok(!JSON.stringify(json).includes(SECRET_SENTINEL))
    }

    // Confirm motorcycle sent scooter+highway rather than falling back to car
    const motoQuery = capturedUpstreamQueries[2]
    assert.equal(motoQuery.searchParams.get('transportMode'), 'scooter')
    assert.equal(motoQuery.searchParams.get('scooter[allowHighway]'), 'true')
  })

  it('rejects invalid coordinates, identical origin/destination, and unsupported vehicle profiles', async () => {
    const invalidLatRes = await fetch(`${apiUrl}/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { latitude: 95, longitude: 79.0882 },
        destination: { latitude: 19.076, longitude: 72.8777 },
        vehicle: { type: 'car' },
      }),
    })
    assert.equal(invalidLatRes.status, 400)

    const identicalRes = await fetch(`${apiUrl}/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { latitude: 21.1458, longitude: 79.0882 },
        destination: { latitude: 21.1458, longitude: 79.0882 },
        vehicle: { type: 'car' },
      }),
    })
    const identicalJson = await identicalRes.json()
    assert.equal(identicalRes.status, 400)
    assert.equal(identicalJson.error.code, 'INVALID_ROUTE_REQUEST')

    const unsupportedVehicleRes = await fetch(`${apiUrl}/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { latitude: 21.1458, longitude: 79.0882 },
        destination: { latitude: 19.076, longitude: 72.8777 },
        vehicle: { type: 'van' },
      }),
    })
    const unsupportedJson = await unsupportedVehicleRes.json()
    assert.equal(unsupportedVehicleRes.status, 422)
    assert.equal(unsupportedJson.error.code, 'UNSUPPORTED_VEHICLE_PROFILE')
  })

  it('maps no-route-found, upstream 429 rate-limit, and malformed JSON cleanly', async () => {
    stubBehavior = 'no_route'
    const noRouteRes = await fetch(`${apiUrl}/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { latitude: 21.1458, longitude: 79.0882 },
        destination: { latitude: 11.6234, longitude: 92.7265 },
        vehicle: { type: 'car' },
      }),
    })
    const noRouteJson = await noRouteRes.json()
    assert.equal(noRouteRes.status, 422)
    assert.equal(noRouteJson.error.code, 'NO_ROUTE_FOUND')

    stubBehavior = 'rate_limit'
    const rlRes = await fetch(`${apiUrl}/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { latitude: 21.1458, longitude: 79.0882 },
        destination: { latitude: 19.076, longitude: 72.8777 },
        vehicle: { type: 'car' },
      }),
    })
    const rlJson = await rlRes.json()
    assert.equal(rlRes.status, 429)
    assert.equal(rlJson.error.code, 'ROUTING_RATE_LIMIT')

    stubBehavior = 'malformed'
    const malformedRes = await fetch(`${apiUrl}/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { latitude: 21.1458, longitude: 79.0882 },
        destination: { latitude: 19.076, longitude: 72.8777 },
        vehicle: { type: 'car' },
      }),
    })
    const malformedJson = await malformedRes.json()
    assert.equal(malformedRes.status, 502)
    assert.equal(malformedJson.error.code, 'ROUTING_MALFORMED_RESPONSE')
    assert.ok(!JSON.stringify(malformedJson).includes(SECRET_SENTINEL))
  })

  it('preserves Step 6 endpoints (health, routing/providers, vehicles/profiles)', async () => {
    const [healthRes, provRes, vehRes] = await Promise.all([
      fetch(`${apiUrl}/health`),
      fetch(`${apiUrl}/routing/providers`),
      fetch(`${apiUrl}/vehicles/profiles`),
    ])

    assert.equal(healthRes.status, 200)
    assert.equal(provRes.status, 200)
    assert.equal(vehRes.status, 200)

    const provJson = await provRes.json()
    assert.equal(provJson.success, true)
    assert.equal(provJson.data.primaryProvider, 'here')
    assert.ok(
      provJson.data.providers.every(
        (p) =>
          Array.isArray(p.capabilities.supportedVehicleCategories) &&
          p.capabilities.supportedVehicleCategories.length > 0,
      ),
    )
  })
})

describe('RaastaAI Native Graph Router (Built From Scratch — Zero External API Keys)', () => {
  let nativeApp
  let nativeApiUrl = ''

  before(async () => {
    process.env.NODE_ENV = 'test'
    process.env.ROUTING_PRIMARY_PROVIDER = 'raasta-engine'
    process.env.ROUTING_FALLBACK_ORDER = 'raasta-engine,here,graphhopper,valhalla'
    process.env.HERE_API_KEY = ''
    process.env.GRAPHHOPPER_API_KEY = ''
    process.env.VALHALLA_BASE_URL = ''

    nativeApp = await NestFactory.create(AppModule, { logger: false })
    nativeApp.setGlobalPrefix('api/v1')
    nativeApp.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    )
    await nativeApp.listen(0, '127.0.0.1')
    nativeApiUrl = `${await nativeApp.getUrl()}/api/v1`
  })

  after(async () => {
    await nativeApp?.close()
  })

  it('reports raasta-engine as configured primary provider without needing external API keys', async () => {
    const res = await fetch(`${nativeApiUrl}/routing/providers`)
    const json = await res.json()
    assert.equal(res.status, 200)
    assert.equal(json.data.primaryProvider, 'raasta-engine')
    const nativeEntry = json.data.providers.find(
      (p) => p.providerId === 'raasta-engine',
    )
    assert.ok(nativeEntry)
    assert.equal(nativeEntry.isConfigured, true)
    assert.equal(nativeEntry.isPrimary, true)
  })

  it('computes real India road routes across all test corridors (intra-city, towns, intercity highways)', async () => {
    const corridors = [
      {
        label: 'Sitabuldi -> MIHAN Nagpur',
        origin: { latitude: 21.1422, longitude: 79.0806 },
        destination: { latitude: 21.0558, longitude: 79.0489 },
        minKm: 8,
        maxKm: 22,
      },
      {
        label: 'Dhamangaon Railway -> Wardha',
        origin: { latitude: 20.7852, longitude: 78.1419 },
        destination: { latitude: 20.7453, longitude: 78.6022 },
        minKm: 45,
        maxKm: 80,
      },
      {
        label: 'Nagpur -> Pune',
        origin: { latitude: 21.1458, longitude: 79.0882 },
        destination: { latitude: 18.5204, longitude: 73.8567 },
        minKm: 620,
        maxKm: 820,
      },
      {
        label: 'Nagpur -> Mumbai',
        origin: { latitude: 21.1458, longitude: 79.0882 },
        destination: { latitude: 19.076, longitude: 72.8777 },
        minKm: 740,
        maxKm: 920,
      },
    ]

    for (const c of corridors) {
      const res = await fetch(`${nativeApiUrl}/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: c.origin,
          destination: c.destination,
          vehicle: { type: 'car' },
        }),
      })
      const json = await res.json()
      assert.equal(res.status, 200, `${c.label} expected HTTP 200`)
      assert.equal(json.success, true)
      assert.equal(json.data.provider, 'raasta-engine')
      assert.equal(json.data.geometry.type, 'LineString')
      assert.ok(json.data.geometry.coordinates.length >= 25, `${c.label} must have dense road polyline`)
      const km = json.data.distanceMeters / 1000
      assert.ok(km >= c.minKm && km <= c.maxKm, `${c.label} km=${km.toFixed(1)}`)
      assert.ok(json.data.durationSeconds >= 300)
      assert.ok(Array.isArray(json.data.instructions) && json.data.instructions.length >= 2)
      assert.equal(typeof json.data.tollInfo?.hasTolls, 'boolean')
      assert.equal(json.data.metadata.confidence, null)
      assert.equal(typeof json.data.summaryLabel, 'string')
      assert.ok(
        Array.isArray(json.data.alternatives) &&
          json.data.alternatives.length >= 2,
        `${c.label} should return multiple distinct alternative corridors`,
      )
    }
  })

  it('calculates genuinely distinct Car vs Motorcycle routes on Pune -> Mumbai', async () => {
    const payloadBase = {
      origin: { latitude: 18.5204, longitude: 73.8567 },
      destination: { latitude: 19.076, longitude: 72.8777 },
    }
    const [carRes, motoRes] = await Promise.all([
      fetch(`${nativeApiUrl}/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payloadBase, vehicle: { type: 'car' } }),
      }),
      fetch(`${nativeApiUrl}/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payloadBase, vehicle: { type: 'motorcycle' } }),
      }),
    ])
    const carJson = await carRes.json()
    const motoJson = await motoRes.json()
    assert.equal(carRes.status, 200)
    assert.equal(motoRes.status, 200)
    assert.ok(
      motoJson.data.warnings.some((w) => w.code === 'RAASTA_MOTORCYCLE_HIGHWAY_FILTER'),
    )
    assert.ok(
      carJson.data.distanceMeters !== motoJson.data.distanceMeters ||
        carJson.data.durationSeconds !== motoJson.data.durationSeconds,
    )
  })

  it('dynamically changes routes for Shortest vs Fastest vs Scenic vs Avoid Expressways/Tolls', async () => {
    const basePayload = {
      origin: { latitude: 18.5204, longitude: 73.8567 }, // Pune
      destination: { latitude: 19.076, longitude: 72.8777 }, // Mumbai
      vehicle: { type: 'car' },
    }

    const [fastestRes, shortestRes, scenicRes, noTollRes] = await Promise.all([
      fetch(`${nativeApiUrl}/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...basePayload,
          preferences: { mode: 'fastest', timeVsDistanceBias: 100 },
        }),
      }),
      fetch(`${nativeApiUrl}/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...basePayload,
          preferences: { mode: 'shortest', timeVsDistanceBias: 0 },
        }),
      }),
      fetch(`${nativeApiUrl}/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...basePayload,
          preferences: { mode: 'scenic', avoidHighways: true },
        }),
      }),
      fetch(`${nativeApiUrl}/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...basePayload,
          preferences: { mode: 'balanced', avoidTolls: true },
        }),
      }),
    ])

    const [fastest, shortest, scenic, noToll] = await Promise.all([
      fastestRes.json(),
      shortestRes.json(),
      scenicRes.json(),
      noTollRes.json(),
    ])

    assert.equal(fastestRes.status, 200)
    assert.equal(shortestRes.status, 200)
    assert.equal(scenicRes.status, 200)
    assert.equal(noTollRes.status, 200)

    assert.ok(shortest.data.distanceMeters <= fastest.data.distanceMeters)
    assert.ok(fastest.data.durationSeconds <= scenic.data.durationSeconds)
    assert.equal(fastest.data.metadata.appliedPreferences.mode, 'fastest')
    assert.equal(shortest.data.metadata.appliedPreferences.timeVsDistanceBias, 0)
    assert.equal(scenic.data.metadata.appliedPreferences.avoidHighways, true)
    assert.equal(noToll.data.metadata.appliedPreferences.avoidTolls, true)
    assert.ok(
      scenic.data.warnings.some((w) => w.code === 'HIGHWAYS_AVOIDED'),
    )
    assert.ok(
      noToll.data.warnings.some(
        (w) =>
          w.code === 'TOLL_ROADS_AVOIDED' || w.code === 'TOLL_PARTIAL_BYPASS',
      ),
    )
  })

  it('rejects unreachable routes across open sea (Nagpur -> Port Blair) cleanly', async () => {
    const res = await fetch(`${nativeApiUrl}/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { latitude: 21.1458, longitude: 79.0882 },
        destination: { latitude: 11.6234, longitude: 92.7265 },
        vehicle: { type: 'car' },
      }),
    })
    const json = await res.json()
    assert.equal(res.status, 422)
    assert.equal(json.error.code, 'NO_ROUTE_FOUND')
  })
})
