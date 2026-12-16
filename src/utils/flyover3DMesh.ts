import { MercatorCoordinate } from 'maplibre-gl'
import type {
  FlyoverGuidanceEvent,
  LngLatCoordinate,
  RouteResponse,
} from '@raasta/shared-types'

const DECK_PEAK_ELEVATION_M = 6.2
const BARRIER_HEIGHT_M = 0.86
const SOFFIT_DEPTH_M = 1.28

export interface ElevatedSpanInterval {
  id: string
  startAlongM: number
  endAlongM: number
  rampLenM: number
  peakMeters: number
}

export interface CompiledFlyoverStructureMesh {
  vertices: Float32Array
  vertexCount: number
  refLng: number
  refLat: number
  elevatedSpans: ElevatedSpanInterval[]
}

export interface ElevationSample {
  elevationMeters: number
  slopePitchDeg: number
}

interface MetricStation {
  x: number
  y: number
  z: number
  alongM: number
  tx: number
  ty: number
  rx: number
  ry: number
}

class MeshVertexBuilder {
  private buf: number[] = []

  get count(): number {
    return this.buf.length / 14
  }

  toFloat32Array(): Float32Array {
    return new Float32Array(this.buf)
  }

  private pushVertex(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    r: number,
    g: number,
    b: number,
    a: number,
    emissive: number,
    matFlag: number,
  ): void {
    this.buf.push(
      x,
      y,
      z,
      nx,
      ny,
      nz,
      r,
      g,
      b,
      a,
      emissive,
      matFlag,
      0,
      0,
    )
  }

  pushQuad(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    rgba: [number, number, number, number],
    matFlag = 2.0,
    emissive = 0.0,
  ): void {
    const ux = p1[0] - p0[0]
    const uy = p1[1] - p0[1]
    const uz = p1[2] - p0[2]
    const vx = p2[0] - p0[0]
    const vy = p2[1] - p0[1]
    const vz = p2[2] - p0[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len

    const [r, g, b, a] = rgba
    this.pushVertex(p0[0], p0[1], p0[2], nx, ny, nz, r, g, b, a, emissive, matFlag)
    this.pushVertex(p1[0], p1[1], p1[2], nx, ny, nz, r, g, b, a, emissive, matFlag)
    this.pushVertex(p2[0], p2[1], p2[2], nx, ny, nz, r, g, b, a, emissive, matFlag)
    this.pushVertex(p0[0], p0[1], p0[2], nx, ny, nz, r, g, b, a, emissive, matFlag)
    this.pushVertex(p2[0], p2[1], p2[2], nx, ny, nz, r, g, b, a, emissive, matFlag)
    this.pushVertex(p3[0], p3[1], p3[2], nx, ny, nz, r, g, b, a, emissive, matFlag)
  }

  /** Extrudes an oriented box from [cx, cy, zBottom] to [cx, cy, zTop] aligned with tangent (tx, ty) and right (rx, ry). */
  pushOrientedBox(
    cx: number,
    cy: number,
    zBottom: number,
    zTop: number,
    halfWidth: number,
    halfLength: number,
    tx: number,
    ty: number,
    rx: number,
    ry: number,
    rgba: [number, number, number, number],
    matFlag = 2.0,
  ): void {
    const pt = (sRight: number, sFwd: number, z: number): [number, number, number] => [
      cx + rx * sRight + tx * sFwd,
      cy + ry * sRight + ty * sFwd,
      z,
    ]
    const bfl = pt(-halfWidth, halfLength, zBottom)
    const bfr = pt(halfWidth, halfLength, zBottom)
    const brr = pt(halfWidth, -halfLength, zBottom)
    const brl = pt(-halfWidth, -halfLength, zBottom)

    const tfl = pt(-halfWidth, halfLength, zTop)
    const tfr = pt(halfWidth, halfLength, zTop)
    const trr = pt(halfWidth, -halfLength, zTop)
    const trl = pt(-halfWidth, -halfLength, zTop)

    // Top face
    this.pushQuad(trl, trr, tfr, tfl, rgba, matFlag)
    // Sides
    this.pushQuad(brl, brr, trr, trl, rgba, matFlag)
    this.pushQuad(brr, bfr, tfr, trr, rgba, matFlag)
    this.pushQuad(bfr, bfl, tfl, tfr, rgba, matFlag)
    this.pushQuad(bfl, brl, trl, tfl, rgba, matFlag)
  }
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return c * c * (3 - 2 * c)
}

function haversineMeters(a: LngLatCoordinate, b: LngLatCoordinate): number {
  const R = 6_371_008.8
  const dLat = ((b[1] - a[1]) * Math.PI) / 180
  const dLng = ((b[0] - a[0]) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[1] * Math.PI) / 180) *
      Math.cos((b[1] * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)))
}

function smoothPolylineChaikin(
  coords: LngLatCoordinate[],
  passes = 2,
): LngLatCoordinate[] {
  let pts = coords
  for (let p = 0; p < passes; p += 1) {
    if (pts.length < 3) return pts
    const out: LngLatCoordinate[] = [pts[0]!]
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i]!
      const b = pts[i + 1]!
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25])
      out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75])
    }
    out.push(pts[pts.length - 1]!)
    pts = out
  }
  return pts
}

function resampleCoordsUniform(
  rawCoords: LngLatCoordinate[],
  stepMeters = 12,
): { points: LngLatCoordinate[]; cumM: number[]; totalM: number } {
  const coords = smoothPolylineChaikin(rawCoords, 2)
  if (coords.length < 2) {
    return { points: coords, cumM: [0], totalM: 0 }
  }
  const srcCum: number[] = [0]
  let total = 0
  for (let i = 1; i < coords.length; i++) {
    total += haversineMeters(coords[i - 1]!, coords[i]!)
    srcCum.push(total)
  }
  if (total < 15) {
    return { points: coords, cumM: srcCum, totalM: total }
  }

  const count = Math.max(4, Math.min(120, Math.ceil(total / stepMeters)))
  const points: LngLatCoordinate[] = []
  const cumM: number[] = []
  let srcIdx = 0

  for (let k = 0; k <= count; k++) {
    const targetM = (k / count) * total
    while (srcIdx < srcCum.length - 2 && srcCum[srcIdx + 1]! < targetM) {
      srcIdx += 1
    }
    const d0 = srcCum[srcIdx]!
    const d1 = srcCum[srcIdx + 1]!
    const t = d1 > d0 + 1e-4 ? (targetM - d0) / (d1 - d0) : 0
    const a = coords[srcIdx]!
    const b = coords[srcIdx + 1]!
    points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    cumM.push(targetM)
  }

  return { points, cumM, totalM: total }
}

function evalDeckProfile(
  alongM: number,
  totalM: number,
  rampLenM: number,
  peakM: number,
): number {
  if (totalM <= 1) return 0
  if (alongM <= 0 || alongM >= totalM) return 0.06
  if (alongM < rampLenM) {
    return 0.06 + (peakM - 0.06) * smoothstep01(alongM / rampLenM)
  }
  if (alongM > totalM - rampLenM) {
    return 0.06 + (peakM - 0.06) * smoothstep01((totalM - alongM) / rampLenM)
  }
  return peakM
}

function appendElevatedFlyoverGeometry(
  builder: MeshVertexBuilder,
  centerline: LngLatCoordinate[],
  mercRef: MercatorCoordinate,
  meterUnit: number,
): void {
  const { points, cumM, totalM } = resampleCoordsUniform(centerline, 12)
  if (points.length < 3 || totalM < 55) return

  const rampLenM = Math.min(84, totalM * 0.24)

  // Convert into metric local plane relative to mercRef (exact Double64 difference -> clean Float32!)
  const stations: MetricStation[] = []
  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!
    const m = MercatorCoordinate.fromLngLat(pt, 0)
    const alongM = cumM[i]!
    stations.push({
      x: (m.x - mercRef.x) / meterUnit,
      y: (m.y - mercRef.y) / meterUnit,
      z: evalDeckProfile(alongM, totalM, rampLenM, DECK_PEAK_ELEVATION_M),
      alongM,
      tx: 1,
      ty: 0,
      rx: 0,
      ry: 1,
    })
  }

  for (let i = 0; i < stations.length; i++) {
    const prev = stations[Math.max(0, i - 1)]!
    const next = stations[Math.min(stations.length - 1, i + 1)]!
    const dx = next.x - prev.x
    const dy = next.y - prev.y
    const len = Math.hypot(dx, dy) || 1
    const tx = dx / len
    const ty = dy / len
    stations[i]!.tx = tx
    stations[i]!.ty = ty
    stations[i]!.rx = -ty
    stations[i]!.ry = tx
  }

  // Palette (calm architectural slate-asphalt + cool concrete piers + warm amber shoulder lines)
  const ASPHALT: [number, number, number, number] = [0.19, 0.22, 0.27, 1.0]
  const CONC_LIGHT: [number, number, number, number] = [0.81, 0.84, 0.88, 1.0]
  const CONC_MID: [number, number, number, number] = [0.64, 0.69, 0.75, 1.0]
  const CONC_PIER: [number, number, number, number] = [0.55, 0.6, 0.67, 1.0]
  const STEEL_RAIL: [number, number, number, number] = [0.3, 0.36, 0.43, 1.0]
  const DASH_WHITE: [number, number, number, number] = [0.95, 0.96, 0.98, 1.0]
  const EDGE_AMBER: [number, number, number, number] = [0.92, 0.72, 0.16, 1.0]

  const halfRoadW = 4.65
  const halfDeckOuter = 5.2
  const halfSoffitBottom = 2.65
  const barrierIn = 4.72
  const barrierOut = 5.22

  const ptAt = (
    s: MetricStation,
    lateralM: number,
    z: number,
  ): [number, number, number] => [
    s.x + s.rx * lateralM,
    s.y + s.ry * lateralM,
    z,
  ]

  let nextPierAlongM = rampLenM + 14

  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i]!
    const b = stations[i + 1]!

    // 1. Dark asphalt roadway top surface
    builder.pushQuad(
      ptAt(a, -halfRoadW, a.z),
      ptAt(a, halfRoadW, a.z),
      ptAt(b, halfRoadW, b.z),
      ptAt(b, -halfRoadW, b.z),
      ASPHALT,
      2.0,
    )

    // 2. Warm amber edge markings
    for (const sideSign of [-1, 1] as const) {
      const eIn = sideSign * 4.22
      const eOut = sideSign * 4.42
      builder.pushQuad(
        ptAt(a, Math.min(eIn, eOut), a.z + 0.03),
        ptAt(a, Math.max(eIn, eOut), a.z + 0.03),
        ptAt(b, Math.max(eIn, eOut), b.z + 0.03),
        ptAt(b, Math.min(eIn, eOut), b.z + 0.03),
        EDGE_AMBER,
        4.8,
        0.15,
      )
    }

    // 3. Dashed center lane stripe every alternating segment
    if (i % 2 === 0) {
      builder.pushQuad(
        ptAt(a, -0.14, a.z + 0.03),
        ptAt(a, 0.14, a.z + 0.03),
        ptAt(b, 0.14, b.z + 0.03),
        ptAt(b, -0.14, b.z + 0.03),
        DASH_WHITE,
        0.0,
      )
    }

    // 4. Sculpted Concrete New Jersey Side Crash Barriers + Steel Rail Top
    for (const side of [-1, 1] as const) {
      const innerX = side === -1 ? -barrierIn : barrierIn
      const outerX = side === -1 ? -barrierOut : barrierOut
      const midTop = side === -1 ? -(barrierIn + 0.14) : barrierIn + 0.14
      const midOut = side === -1 ? -(barrierOut - 0.12) : barrierOut - 0.12
      const zaTop = a.z + BARRIER_HEIGHT_M
      const zbTop = b.z + BARRIER_HEIGHT_M

      // Inner face (facing vehicles)
      builder.pushQuad(
        ptAt(a, innerX, a.z),
        ptAt(b, innerX, b.z),
        ptAt(b, midTop, zbTop),
        ptAt(a, midTop, zaTop),
        CONC_LIGHT,
        2.0,
      )
      // Outer fascia
      builder.pushQuad(
        ptAt(a, outerX, a.z),
        ptAt(a, midOut, zaTop),
        ptAt(b, midOut, zbTop),
        ptAt(b, outerX, b.z),
        CONC_MID,
        2.0,
      )
      // Top steel coping rail
      builder.pushQuad(
        ptAt(a, midTop, zaTop + 0.06),
        ptAt(a, midOut, zaTop + 0.06),
        ptAt(b, midOut, zbTop + 0.06),
        ptAt(b, midTop, zbTop + 0.06),
        STEEL_RAIL,
        1.0,
      )
    }

    // 5. Box-Girder Deck Fascia / Tapered Earth-Anchored Approach Retaining Walls
    const avgZ = (a.z + b.z) * 0.5
    const aBotZ = a.z > 2.15 ? a.z - SOFFIT_DEPTH_M : -1.4
    const bBotZ = b.z > 2.15 ? b.z - SOFFIT_DEPTH_M : -1.4
    const aSoffitHalf = a.z > 2.15 ? halfSoffitBottom : halfDeckOuter
    const bSoffitHalf = b.z > 2.15 ? halfSoffitBottom : halfDeckOuter

    // Left bevelled concrete box girder side
    builder.pushQuad(
      ptAt(a, -halfDeckOuter, a.z),
      ptAt(b, -halfDeckOuter, b.z),
      ptAt(b, -bSoffitHalf, bBotZ),
      ptAt(a, -aSoffitHalf, aBotZ),
      CONC_MID,
      2.0,
    )
    // Right bevelled concrete box girder side
    builder.pushQuad(
      ptAt(a, halfDeckOuter, a.z),
      ptAt(a, aSoffitHalf, aBotZ),
      ptAt(b, bSoffitHalf, bBotZ),
      ptAt(b, halfDeckOuter, b.z),
      CONC_MID,
      2.0,
    )
    // Underbelly soffit plate on elevated bridge span
    if (avgZ > 2.15) {
      builder.pushQuad(
        ptAt(a, -aSoffitHalf, aBotZ),
        ptAt(b, -bSoffitHalf, bBotZ),
        ptAt(b, bSoffitHalf, bBotZ),
        ptAt(a, aSoffitHalf, aBotZ),
        CONC_PIER,
        2.0,
      )
    }

    // 6. Concrete T-Piers & Crosshead Caps under elevated viaduct span (~44m spacing)
    if (a.z >= 3.2 && a.alongM >= nextPierAlongM && a.alongM <= totalM - rampLenM - 10) {
      nextPierAlongM = a.alongM + 44
      const capTopZ = a.z - SOFFIT_DEPTH_M + 0.08
      const capBotZ = capTopZ - 0.55
      const pierFootZ = -6.0

      // Main reinforced concrete column shaft anchored cleanly into ground
      builder.pushOrientedBox(
        a.x,
        a.y,
        pierFootZ,
        capBotZ + 0.05,
        1.15,
        0.95,
        a.tx,
        a.ty,
        a.rx,
        a.ry,
        CONC_PIER,
        2.0,
      )
      // Flared hammerhead pier crosshead cradling deck soffit
      builder.pushOrientedBox(
        a.x,
        a.y,
        capBotZ,
        capTopZ,
        3.4,
        1.1,
        a.tx,
        a.ty,
        a.rx,
        a.ry,
        CONC_LIGHT,
        2.0,
      )
    }
  }
}

function appendUnderpassPortal(
  builder: MeshVertexBuilder,
  spanCoords: LngLatCoordinate[],
  mercRef: MercatorCoordinate,
  meterUnit: number,
): void {
  if (spanCoords.length < 2) return
  const p0 = spanCoords[0]!
  const p1 = spanCoords[1]!
  const m0 = MercatorCoordinate.fromLngLat(p0, 0)
  const m1 = MercatorCoordinate.fromLngLat(p1, 0)
  const x0 = (m0.x - mercRef.x) / meterUnit
  const y0 = (m0.y - mercRef.y) / meterUnit
  const dx = (m1.x - m0.x) / meterUnit
  const dy = (m1.y - m0.y) / meterUnit
  const len = Math.hypot(dx, dy) || 1
  const tx = dx / len
  const ty = dy / len
  const rx = -ty
  const ry = tx

  const PORTAL_WALL: [number, number, number, number] = [0.68, 0.72, 0.78, 1.0]
  const GANTRY_DARK: [number, number, number, number] = [0.22, 0.27, 0.34, 1.0]
  const STRIPE_AMBER: [number, number, number, number] = [0.95, 0.7, 0.14, 1.0]

  // Twin side retaining portal walls at underpass mouth
  for (const side of [-1, 1] as const) {
    builder.pushOrientedBox(
      x0 + rx * (side * 5.2),
      y0 + ry * (side * 5.2),
      -1.5,
      4.9,
      0.55,
      9.0,
      tx,
      ty,
      rx,
      ry,
      PORTAL_WALL,
      2.0,
    )
  }
  // Overhead concrete lintel gantry spanning underpass entry
  builder.pushOrientedBox(
    x0 + tx * 4.5,
    y0 + ty * 4.5,
    4.65,
    5.8,
    5.6,
    2.4,
    tx,
    ty,
    rx,
    ry,
    GANTRY_DARK,
    0.0,
  )
  // High-visibility clearance stripe
  builder.pushOrientedBox(
    x0 + tx * 3.25,
    y0 + ty * 3.25,
    4.75,
    5.05,
    5.2,
    0.25,
    tx,
    ty,
    rx,
    ry,
    STRIPE_AMBER,
    4.8,
  )
}

export function buildFlyoverStructuresForRoute(
  route: RouteResponse | null,
): CompiledFlyoverStructureMesh | null {
  const advisories: FlyoverGuidanceEvent[] = route?.flyoverAdvisories ?? []
  if (advisories.length === 0) return null

  let refCoord: LngLatCoordinate | null = null
  for (const ev of advisories) {
    if (ev.spanCoordinates.length >= 2) {
      refCoord = ev.spanCoordinates[0]!
      break
    }
    if (ev.avoidBranchCoordinates && ev.avoidBranchCoordinates.length >= 2) {
      refCoord = ev.avoidBranchCoordinates[0]!
      break
    }
  }
  if (!refCoord) return null

  const mercRef = MercatorCoordinate.fromLngLat(refCoord, 0)
  const meterUnit = mercRef.meterInMercatorCoordinateUnits()
  const builder = new MeshVertexBuilder()
  const elevatedSpans: ElevatedSpanInterval[] = []

  for (const ev of advisories) {
    if (ev.action === 'take_flyover') {
      if (ev.spanCoordinates.length >= 2) {
        appendElevatedFlyoverGeometry(
          builder,
          ev.spanCoordinates,
          mercRef,
          meterUnit,
        )
        const spanLen = Math.max(60, ev.spanMeters)
        elevatedSpans.push({
          id: ev.id,
          startAlongM: ev.entryDistanceMeters,
          endAlongM: ev.entryDistanceMeters + spanLen,
          rampLenM: Math.min(84, spanLen * 0.24),
          peakMeters: DECK_PEAK_ELEVATION_M,
        })
      }
    } else if (
      (ev.action === 'keep_side_road' || ev.action === 'keep_surface_road') &&
      ev.avoidBranchCoordinates &&
      ev.avoidBranchCoordinates.length >= 2
    ) {
      // Draw adjacent elevated flyover overhead/beside so surface rider sees the real 3D structure
      appendElevatedFlyoverGeometry(
        builder,
        ev.avoidBranchCoordinates,
        mercRef,
        meterUnit,
      )
    } else if (ev.action === 'take_underpass') {
      appendUnderpassPortal(builder, ev.spanCoordinates, mercRef, meterUnit)
    }
  }

  elevatedSpans.sort((a, b) => a.startAlongM - b.startAlongM)

  if (builder.count === 0) return null
  return {
    vertices: builder.toFloat32Array(),
    vertexCount: builder.count,
    refLng: refCoord[0],
    refLat: refCoord[1],
    elevatedSpans,
  }
}

export function extractElevatedFlyoverSpans(
  route: RouteResponse | null,
): ElevatedSpanInterval[] {
  const advisories: FlyoverGuidanceEvent[] = route?.flyoverAdvisories ?? []
  const spans: ElevatedSpanInterval[] = []
  for (const ev of advisories) {
    if (ev.action === 'take_flyover' && ev.spanCoordinates.length >= 2) {
      const spanLen = Math.max(60, ev.spanMeters)
      spans.push({
        id: ev.id,
        startAlongM: ev.entryDistanceMeters,
        endAlongM: ev.entryDistanceMeters + spanLen,
        rampLenM: Math.min(84, spanLen * 0.24),
        peakMeters: DECK_PEAK_ELEVATION_M,
      })
    }
  }
  spans.sort((a, b) => a.startAlongM - b.startAlongM)
  return spans
}

export function sampleRouteFlyoverElevation(
  spans: ElevatedSpanInterval[],
  alongM: number,
): ElevationSample {
  if (spans.length === 0) {
    return { elevationMeters: 0, slopePitchDeg: 0 }
  }
  for (let i = 0; i < spans.length; i += 1) {
    const sp = spans[i]!
    if (alongM < sp.startAlongM || alongM > sp.endAlongM) continue
    const localM = alongM - sp.startAlongM
    const totalM = sp.endAlongM - sp.startAlongM
    const r = Math.max(10, sp.rampLenM)
    if (localM < r) {
      const t = localM / r
      const z = sp.peakMeters * smoothstep01(t)
      const dzDs = (sp.peakMeters * 6 * t * (1 - t)) / r
      return {
        elevationMeters: z,
        slopePitchDeg: (Math.atan(dzDs) * 180) / Math.PI,
      }
    }
    if (localM > totalM - r) {
      const t = (totalM - localM) / r
      const z = sp.peakMeters * smoothstep01(t)
      const dzDs = -(sp.peakMeters * 6 * t * (1 - t)) / r
      return {
        elevationMeters: z,
        slopePitchDeg: (Math.atan(dzDs) * 180) / Math.PI,
      }
    }
    return { elevationMeters: sp.peakMeters, slopePitchDeg: 0 }
  }
  return { elevationMeters: 0, slopePitchDeg: 0 }
}
