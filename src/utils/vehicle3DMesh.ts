import type { SupportedRouteVehicle } from '../hooks/useRouteCalculation'

export type Vec3 = [number, number, number]
export type Vec2 = [number, number]
export type RgbaColor = [number, number, number, number]

/**
 * Material classes read by Vehicle3DLayer's PBR-inspired WebGL2 shader:
 * 0 = metallic clearcoat body paint (Fresnel sky sheen + underside AO)
 * 1 = automotive tinted glass (high gloss mirror Fresnel reflection)
 * 2 = matte rubber / cladding / dark chassis
 * 3 = ground contact + sun-cast drop shadow (no specular)
 * 4 = LED brake / tail lamp (intensifies dynamically on braking)
 * 5 = LED headlight / amber beacon / soft road light beam
 * 6 = spinning wheel rim / lug / tire tread rotated by shader around a_axleYZ
 */
export const MAT_PAINT = 0
export const MAT_GLASS = 1
export const MAT_MATTE = 2
export const MAT_SHADOW = 3
export const MAT_BRAKE = 4
export const MAT_LIGHT = 5
export const MAT_WHEEL = 6

export interface VehicleMeshData {
  /**
   * Interleaved Float32Array (14 floats per vertex):
   * [px, py, pz, nx, ny, nz, r, g, b, a, emissive, matFlag, axleY, axleZ]
   */
  vertices: Float32Array
  vertexCount: number
}

const FLOATS_PER_VERTEX = 14

class MeshBuilder {
  private readonly data: number[] = []

  private pushVertex(
    p: Vec3,
    n: Vec3,
    c: RgbaColor,
    emissive: number,
    matFlag: number,
    axleYZ: Vec2,
  ): void {
    this.data.push(
      p[0],
      p[1],
      p[2],
      n[0],
      n[1],
      n[2],
      c[0],
      c[1],
      c[2],
      c[3],
      emissive,
      matFlag,
      axleYZ[0],
      axleYZ[1],
    )
  }

  pushTri(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    color: RgbaColor,
    emissive = 0,
    matFlag = MAT_PAINT,
    axleYZ: Vec2 = [0, 0],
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

    const normal: Vec3 = [nx, ny, nz]
    this.pushVertex(p0, normal, color, emissive, matFlag, axleYZ)
    this.pushVertex(p1, normal, color, emissive, matFlag, axleYZ)
    this.pushVertex(p2, normal, color, emissive, matFlag, axleYZ)
  }

  pushQuad(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3,
    color: RgbaColor,
    emissive = 0,
    matFlag = MAT_PAINT,
    axleYZ: Vec2 = [0, 0],
  ): void {
    this.pushTri(p0, p1, p2, color, emissive, matFlag, axleYZ)
    this.pushTri(p0, p2, p3, color, emissive, matFlag, axleYZ)
  }

  /** Smooth-normal curved cross-section loft along Y for sculpted automotive coachwork. */
  pushLoftedProfile(
    sections: Array<{
      y: number
      zMin: number
      zMax: number
      xMinHalf: number
      xMaxHalf: number
      xMidHalf?: number
      zMidFrac?: number
      roofInset?: number
    }>,
    sideColor: RgbaColor,
    topColor: RgbaColor = sideColor,
    matFlag = MAT_PAINT,
    emissive = 0,
  ): void {
    for (let s = 0; s < sections.length - 1; s += 1) {
      const A = sections[s]!
      const B = sections[s + 1]!

      const aTopHalf = A.xMaxHalf * (1 - (A.roofInset ?? 0))
      const bTopHalf = B.xMaxHalf * (1 - (B.roofInset ?? 0))
      const aMidZ = A.zMin + (A.zMax - A.zMin) * (A.zMidFrac ?? 0.56)
      const bMidZ = B.zMin + (B.zMax - B.zMin) * (B.zMidFrac ?? 0.56)
      const aMidX = A.xMidHalf ?? Math.max(A.xMinHalf, A.xMaxHalf * 1.03)
      const bMidX = B.xMidHalf ?? Math.max(B.xMinHalf, B.xMaxHalf * 1.03)

      // Top deck
      this.pushQuad(
        [-aTopHalf, A.y, A.zMax],
        [aTopHalf, A.y, A.zMax],
        [bTopHalf, B.y, B.zMax],
        [-bTopHalf, B.y, B.zMax],
        topColor,
        emissive,
        matFlag,
      )
      // Bottom underbody
      this.pushQuad(
        [A.xMinHalf, A.y, A.zMin],
        [-A.xMinHalf, A.y, A.zMin],
        [-B.xMinHalf, B.y, B.zMin],
        [B.xMinHalf, B.y, B.zMin],
        [0.08, 0.1, 0.12, 1],
        0,
        MAT_MATTE,
      )
      // Lower & upper beveled left/right flanks for crisp highlight lines
      this.pushQuad(
        [-A.xMinHalf, A.y, A.zMin],
        [-aMidX, A.y, aMidZ],
        [-bMidX, B.y, bMidZ],
        [-B.xMinHalf, B.y, B.zMin],
        sideColor,
        emissive,
        matFlag,
      )
      this.pushQuad(
        [-aMidX, A.y, aMidZ],
        [-aTopHalf, A.y, A.zMax],
        [-bTopHalf, B.y, B.zMax],
        [-bMidX, B.y, bMidZ],
        sideColor,
        emissive,
        matFlag,
      )
      this.pushQuad(
        [aMidX, A.y, aMidZ],
        [A.xMinHalf, A.y, A.zMin],
        [B.xMinHalf, B.y, B.zMin],
        [bMidX, B.y, bMidZ],
        sideColor,
        emissive,
        matFlag,
      )
      this.pushQuad(
        [aTopHalf, A.y, A.zMax],
        [aMidX, A.y, aMidZ],
        [bMidX, B.y, bMidZ],
        [bTopHalf, B.y, B.zMax],
        sideColor,
        emissive,
        matFlag,
      )
    }

    // Cap front & rear faces cleanly
    const first = sections[0]!
    const last = sections[sections.length - 1]!
    const fTop = first.xMaxHalf * (1 - (first.roofInset ?? 0))
    const lTop = last.xMaxHalf * (1 - (last.roofInset ?? 0))
    this.pushQuad(
      [first.xMinHalf, first.y, first.zMin],
      [-first.xMinHalf, first.y, first.zMin],
      [-fTop, first.y, first.zMax],
      [fTop, first.y, first.zMax],
      sideColor,
      emissive,
      matFlag,
    )
    this.pushQuad(
      [-last.xMinHalf, last.y, last.zMin],
      [last.xMinHalf, last.y, last.zMin],
      [lTop, last.y, last.zMax],
      [-lTop, last.y, last.zMax],
      sideColor,
      emissive,
      matFlag,
    )
  }

  pushTaperedBox(
    bX0: number,
    bX1: number,
    bY0: number,
    bY1: number,
    z0: number,
    tX0: number,
    tX1: number,
    tY0: number,
    tY1: number,
    z1: number,
    color: RgbaColor,
    emissive = 0,
    topColor: RgbaColor = color,
    matFlag = MAT_PAINT,
  ): void {
    const b0: Vec3 = [bX0, bY0, z0]
    const b1: Vec3 = [bX1, bY0, z0]
    const b2: Vec3 = [bX1, bY1, z0]
    const b3: Vec3 = [bX0, bY1, z0]

    const t0: Vec3 = [tX0, tY0, z1]
    const t1: Vec3 = [tX1, tY0, z1]
    const t2: Vec3 = [tX1, tY1, z1]
    const t3: Vec3 = [tX0, tY1, z1]

    this.pushQuad(t0, t1, t2, t3, topColor, emissive, matFlag)
    this.pushQuad(b3, b2, b1, b0, color, emissive, matFlag)
    this.pushQuad(b3, b2, t2, t3, color, emissive, matFlag)
    this.pushQuad(b1, b0, t0, t1, color, emissive, matFlag)
    this.pushQuad(b0, b3, t3, t0, color, emissive, matFlag)
    this.pushQuad(b2, b1, t1, t2, color, emissive, matFlag)
  }

  pushBox(
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    color: RgbaColor,
    emissive = 0,
    topColor: RgbaColor = color,
    matFlag = MAT_PAINT,
  ): void {
    this.pushTaperedBox(
      x0,
      x1,
      y0,
      y1,
      z0,
      x0,
      x1,
      y0,
      y1,
      z1,
      color,
      emissive,
      topColor,
      matFlag,
    )
  }

  /**
   * Multi-layer wheel with spinning alloy spokes, tread ribs, drilled brake disc & caliper.
   * Uses MAT_WHEEL + axleYZ so the vertex shader rotates spokes & tires smoothly at true speed.
   */
  pushWheelX(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    widthX: number,
    tireColor: RgbaColor,
    hubColor: RgbaColor,
    segments = 24,
    withBrakeCaliper = true,
  ): void {
    const halfW = widthX * 0.5
    const xL = cx - halfW
    const xR = cx + halfW
    const treadOuterR = radius
    const treadBevelR = radius * 0.94
    const rimR = radius * 0.68
    const hubCapR = rimR * 0.34
    const axle: Vec2 = [cy, cz]

    for (let i = 0; i < segments; i += 1) {
      const a0 = (i / segments) * Math.PI * 2
      const a1 = ((i + 1) / segments) * Math.PI * 2
      const dy0 = Math.cos(a0)
      const dz0 = Math.sin(a0)
      const dy1 = Math.cos(a1)
      const dz1 = Math.sin(a1)

      // Subtle tread block alternation for real rotational legibility
      const treadShade: RgbaColor =
        i % 2 === 0
          ? tireColor
          : [tireColor[0] * 1.18, tireColor[1] * 1.18, tireColor[2] * 1.18, 1]

      const p0L: Vec3 = [xL + widthX * 0.08, cy + treadOuterR * dy0, cz + treadOuterR * dz0]
      const p1L: Vec3 = [xL + widthX * 0.08, cy + treadOuterR * dy1, cz + treadOuterR * dz1]
      const p0R: Vec3 = [xR - widthX * 0.08, cy + treadOuterR * dy0, cz + treadOuterR * dz0]
      const p1R: Vec3 = [xR - widthX * 0.08, cy + treadOuterR * dy1, cz + treadOuterR * dz1]
      this.pushQuad(p0L, p0R, p1R, p1L, treadShade, 0, MAT_WHEEL, axle)

      // Chamfered tire shoulders + sidewalls
      const s0L: Vec3 = [xL, cy + treadBevelR * dy0, cz + treadBevelR * dz0]
      const s1L: Vec3 = [xL, cy + treadBevelR * dy1, cz + treadBevelR * dz1]
      const s0R: Vec3 = [xR, cy + treadBevelR * dy0, cz + treadBevelR * dz0]
      const s1R: Vec3 = [xR, cy + treadBevelR * dy1, cz + treadBevelR * dz1]
      this.pushQuad(s0L, p0L, p1L, s1L, tireColor, 0, MAT_WHEEL, axle)
      this.pushQuad(p0R, s0R, s1R, p1R, tireColor, 0, MAT_WHEEL, axle)

      const r0L: Vec3 = [xL, cy + rimR * dy0, cz + rimR * dz0]
      const r1L: Vec3 = [xL, cy + rimR * dy1, cz + rimR * dz1]
      const r0R: Vec3 = [xR, cy + rimR * dy0, cz + rimR * dz0]
      const r1R: Vec3 = [xR, cy + rimR * dy1, cz + rimR * dz1]
      this.pushQuad(s0L, s1L, r1L, r0L, tireColor, 0, MAT_WHEEL, axle)
      this.pushQuad(r0R, r1R, s1R, s0R, tireColor, 0, MAT_WHEEL, axle)

      // Recessed dark wheel barrel & brushed alloy outer lip
      const c0L: Vec3 = [xL + widthX * 0.1, cy + hubCapR * dy0, cz + hubCapR * dz0]
      const c1L: Vec3 = [xL + widthX * 0.1, cy + hubCapR * dy1, cz + hubCapR * dz1]
      const c0R: Vec3 = [xR - widthX * 0.1, cy + hubCapR * dy0, cz + hubCapR * dz0]
      const c1R: Vec3 = [xR - widthX * 0.1, cy + hubCapR * dy1, cz + hubCapR * dz1]
      const cavityColor: RgbaColor = [0.11, 0.13, 0.16, 1]
      this.pushQuad(r0L, r1L, c1L, c0L, cavityColor, 0, MAT_WHEEL, axle)
      this.pushQuad(c0R, c1R, r1R, r0R, cavityColor, 0, MAT_WHEEL, axle)

      // Alloy center cap
      this.pushTri([xL - 0.008, cy, cz], c1L, c0L, hubColor, 0.05, MAT_WHEEL, axle)
      this.pushTri([xR + 0.008, cy, cz], c0R, c1R, hubColor, 0.05, MAT_WHEEL, axle)
    }

    // 5 crisp rotating 3D alloy spokes on both sides
    const spokes = 5
    for (let s = 0; s < spokes; s += 1) {
      const ang = (s / spokes) * Math.PI * 2
      const cosA = Math.cos(ang)
      const sinA = Math.sin(ang)
      const pY = -sinA * (radius * 0.065)
      const pZ = cosA * (radius * 0.065)
      const tipY = cosA * rimR * 0.96
      const tipZ = sinA * rimR * 0.96
      const rootY = cosA * hubCapR * 0.85
      const rootZ = sinA * hubCapR * 0.85

      this.pushQuad(
        [xL - 0.006, cy + rootY - pY, cz + rootZ - pZ],
        [xL - 0.006, cy + tipY - pY * 0.65, cz + tipZ - pZ * 0.65],
        [xL - 0.006, cy + tipY + pY * 0.65, cz + tipZ + pZ * 0.65],
        [xL - 0.006, cy + rootY + pY, cz + rootZ + pZ],
        hubColor,
        0.08,
        MAT_WHEEL,
        axle,
      )
      this.pushQuad(
        [xR + 0.006, cy + rootY + pY, cz + rootZ + pZ],
        [xR + 0.006, cy + tipY + pY * 0.65, cz + tipZ + pZ * 0.65],
        [xR + 0.006, cy + tipY - pY * 0.65, cz + tipZ - pZ * 0.65],
        [xR + 0.006, cy + rootY - pY, cz + rootZ - pZ],
        hubColor,
        0.08,
        MAT_WHEEL,
        axle,
      )
    }

    // Stationary red performance brake caliper tucked neatly behind spinning spokes
    if (withBrakeCaliper) {
      const caliperColor: RgbaColor = [0.78, 0.12, 0.14, 1]
      this.pushBox(
        xL + widthX * 0.04,
        xL + widthX * 0.24,
        cy + rimR * 0.25,
        cy + rimR * 0.65,
        cz + rimR * 0.12,
        cz + rimR * 0.56,
        caliperColor,
        0.05,
        caliperColor,
        MAT_MATTE,
      )
      this.pushBox(
        xR - widthX * 0.24,
        xR - widthX * 0.04,
        cy + rimR * 0.25,
        cy + rimR * 0.65,
        cz + rimR * 0.12,
        cz + rimR * 0.56,
        caliperColor,
        0.05,
        caliperColor,
        MAT_MATTE,
      )
    }
  }

  /** Builds a 3D cylindrical strut/frame tube connecting any two 3D points. */
  pushStrut(
    a: Vec3,
    b: Vec3,
    radius: number,
    color: RgbaColor,
    segments = 8,
    emissive = 0,
    matFlag = MAT_PAINT,
  ): void {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz)
    if (len < 1e-4) return

    const dir: Vec3 = [dx / len, dy / len, dz / len]
    const ref: Vec3 = Math.abs(dir[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
    let ux = dir[1] * ref[2] - dir[2] * ref[1]
    let uy = dir[2] * ref[0] - dir[0] * ref[2]
    let uz = dir[0] * ref[1] - dir[1] * ref[0]
    const uLen = Math.hypot(ux, uy, uz) || 1
    ux /= uLen
    uy /= uLen
    uz /= uLen
    const vx = dir[1] * uz - dir[2] * uy
    const vy = dir[2] * ux - dir[0] * uz
    const vz = dir[0] * uy - dir[1] * ux

    for (let i = 0; i < segments; i += 1) {
      const ang0 = (i / segments) * Math.PI * 2
      const ang1 = ((i + 1) / segments) * Math.PI * 2
      const c0 = Math.cos(ang0) * radius
      const s0 = Math.sin(ang0) * radius
      const c1 = Math.cos(ang1) * radius
      const s1 = Math.sin(ang1) * radius

      const a0: Vec3 = [a[0] + ux * c0 + vx * s0, a[1] + uy * c0 + vy * s0, a[2] + uz * c0 + vz * s0]
      const a1: Vec3 = [a[0] + ux * c1 + vx * s1, a[1] + uy * c1 + vy * s1, a[2] + uz * c1 + vz * s1]
      const b0: Vec3 = [b[0] + ux * c0 + vx * s0, b[1] + uy * c0 + vy * s0, b[2] + uz * c0 + vz * s0]
      const b1: Vec3 = [b[0] + ux * c1 + vx * s1, b[1] + uy * c1 + vy * s1, b[2] + uz * c1 + vz * s1]
      this.pushQuad(a0, a1, b1, b0, color, emissive, matFlag)
    }
  }

  /**
   * Realistic three-layer ground shadow:
   * 1) tight dark underbody contact occlusion
   * 2) feathered radial penumbra
   * 3) sun-angled directional cast shadow (offset opposite sun vector)
   */
  pushRealisticShadow(rx: number, ry: number): void {
    const segs = 28
    const center: Vec3 = [0, 0, 0.02]
    const umbra: RgbaColor = [0.02, 0.04, 0.06, 0.56]
    const midShadow: RgbaColor = [0.02, 0.04, 0.06, 0.28]
    const penumbra: RgbaColor = [0.02, 0.04, 0.06, 0.04]
    const castColor: RgbaColor = [0.02, 0.04, 0.06, 0.24]
    const sunOffsetX = -rx * 0.34
    const sunOffsetY = -ry * 0.14

    for (let i = 0; i < segs; i += 1) {
      const a0 = (i / segs) * Math.PI * 2
      const a1 = ((i + 1) / segs) * Math.PI * 2
      const c0 = Math.cos(a0)
      const s0 = Math.sin(a0)
      const c1 = Math.cos(a1)
      const s1 = Math.sin(a1)

      // 1. Directional sun-cast silhouette underneath
      const cast0: Vec3 = [sunOffsetX + c0 * rx * 1.04, sunOffsetY + s0 * ry * 1.02, 0.014]
      const cast1: Vec3 = [sunOffsetX + c1 * rx * 1.04, sunOffsetY + s1 * ry * 1.02, 0.014]
      const castCenter: Vec3 = [sunOffsetX, sunOffsetY, 0.014]
      this.pushTri(castCenter, cast0, cast1, castColor, 0, MAT_SHADOW)

      // 2. Under-chassis core + feathered ambient penumbra
      const in0: Vec3 = [c0 * rx * 0.72, s0 * ry * 0.76, 0.02]
      const in1: Vec3 = [c1 * rx * 0.72, s1 * ry * 0.76, 0.02]
      const out0: Vec3 = [c0 * rx * 1.18, s0 * ry * 1.14, 0.016]
      const out1: Vec3 = [c1 * rx * 1.18, s1 * ry * 1.14, 0.016]
      this.pushTri(center, in0, in1, umbra, 0, MAT_SHADOW)
      this.pushQuad(in0, out0, out1, in1, midShadow, 0, MAT_SHADOW)

      const feather0: Vec3 = [c0 * rx * 1.38, s0 * ry * 1.3, 0.012]
      const feather1: Vec3 = [c1 * rx * 1.38, s1 * ry * 1.3, 0.012]
      this.pushQuad(out0, feather0, feather1, out1, penumbra, 0, MAT_SHADOW)
    }
  }

  /** Smooth multi-slice ellipsoid dome for helmets, shoulder armor & fuel tank contours. */
  pushEllipsoid(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    color: RgbaColor,
    matFlag = MAT_PAINT,
    emissive = 0,
    stacks = 6,
    slices = 14,
  ): void {
    for (let st = 0; st < stacks; st += 1) {
      const phi0 = (st / stacks) * Math.PI - Math.PI * 0.5
      const phi1 = ((st + 1) / stacks) * Math.PI - Math.PI * 0.5
      const cPhi0 = Math.cos(phi0)
      const sPhi0 = Math.sin(phi0)
      const cPhi1 = Math.cos(phi1)
      const sPhi1 = Math.sin(phi1)

      for (let sl = 0; sl < slices; sl += 1) {
        const th0 = (sl / slices) * Math.PI * 2
        const th1 = ((sl + 1) / slices) * Math.PI * 2
        const p00: Vec3 = [cx + rx * cPhi0 * Math.cos(th0), cy + ry * cPhi0 * Math.sin(th0), cz + rz * sPhi0]
        const p10: Vec3 = [cx + rx * cPhi0 * Math.cos(th1), cy + ry * cPhi0 * Math.sin(th1), cz + rz * sPhi0]
        const p11: Vec3 = [cx + rx * cPhi1 * Math.cos(th1), cy + ry * cPhi1 * Math.sin(th1), cz + rz * sPhi1]
        const p01: Vec3 = [cx + rx * cPhi1 * Math.cos(th0), cy + ry * cPhi1 * Math.sin(th0), cz + rz * sPhi1]

        if (st === 0) {
          this.pushTri(p00, p11, p01, color, emissive, matFlag)
        } else if (st === stacks - 1) {
          this.pushTri(p00, p10, p01, color, emissive, matFlag)
        } else {
          this.pushQuad(p00, p10, p11, p01, color, emissive, matFlag)
        }
      }
    }
  }

  /** Soft tapered twin headlight road cone resting just above asphalt ahead of vehicle. */
  pushHeadlightBeams(spreadX: number, startY: number, lengthY: number): void {
    const beamNear: RgbaColor = [1.0, 0.96, 0.82, 0.24]
    const beamFar: RgbaColor = [1.0, 0.96, 0.82, 0.0]
    for (const sign of [-1, 1] as const) {
      const xIn = sign * spreadX * 0.62
      const xOut = sign * spreadX * 1.45
      this.pushQuad(
        [xIn, startY, 0.032],
        [xOut, startY, 0.032],
        [xOut + sign * lengthY * 0.28, startY + lengthY, 0.032],
        [xIn - sign * lengthY * 0.06, startY + lengthY, 0.032],
        beamNear,
        0.85,
        MAT_LIGHT,
      )
      // Feather outer fade tip
      this.pushQuad(
        [xIn - sign * lengthY * 0.06, startY + lengthY, 0.03],
        [xOut + sign * lengthY * 0.28, startY + lengthY, 0.03],
        [xOut + sign * lengthY * 0.44, startY + lengthY * 1.45, 0.028],
        [xIn - sign * lengthY * 0.14, startY + lengthY * 1.45, 0.028],
        beamFar,
        0.35,
        MAT_LIGHT,
      )
    }
  }

  build(): VehicleMeshData {
    const vertices = new Float32Array(this.data)
    return {
      vertices,
      vertexCount: vertices.length / FLOATS_PER_VERTEX,
    }
  }
}

const C_TIRE: RgbaColor = [0.08, 0.09, 0.11, 1]
const C_ALLOY: RgbaColor = [0.84, 0.88, 0.92, 1]
const C_GLASS: RgbaColor = [0.06, 0.14, 0.22, 0.96]
const C_HEADLIGHT: RgbaColor = [1.0, 0.98, 0.88, 1]
const C_TAILLIGHT: RgbaColor = [0.92, 0.1, 0.14, 1]
const C_CHROME: RgbaColor = [0.88, 0.91, 0.94, 1]
const C_TRIM: RgbaColor = [0.12, 0.15, 0.18, 1]

function buildCarMesh(): VehicleMeshData {
  const m = new MeshBuilder()
  const paintPrimary: RgbaColor = [0.07, 0.51, 0.4, 1]
  const paintDeep: RgbaColor = [0.05, 0.36, 0.29, 1]
  const roofPearl: RgbaColor = [0.95, 0.97, 0.97, 1]

  m.pushRealisticShadow(1.22, 2.38)
  m.pushHeadlightBeams(0.68, 2.26, 4.6)

  // 4 rotating 24-segment radial wheels with 5-spoke alloys + red brake calipers
  m.pushWheelX(-0.91, 1.42, 0.37, 0.37, 0.25, C_TIRE, C_ALLOY, 24, true)
  m.pushWheelX(0.91, 1.42, 0.37, 0.37, 0.25, C_TIRE, C_ALLOY, 24, true)
  m.pushWheelX(-0.91, -1.38, 0.37, 0.37, 0.25, C_TIRE, C_ALLOY, 24, true)
  m.pushWheelX(0.91, -1.38, 0.37, 0.37, 0.25, C_TIRE, C_ALLOY, 24, true)

  // Lower aerodynamic bumper lip, side cladding & brushed silver front/rear skid plates
  m.pushBox(-0.94, 0.94, -2.24, 2.28, 0.22, 0.4, C_TRIM, 0, C_TRIM, MAT_MATTE)
  m.pushBox(-0.56, 0.56, 2.18, 2.31, 0.2, 0.36, C_ALLOY, 0, C_ALLOY, MAT_PAINT)
  m.pushBox(-0.56, 0.56, -2.27, -2.14, 0.22, 0.38, C_ALLOY, 0, C_ALLOY, MAT_PAINT)

  // Recessed black wheel-arch flares
  for (const axY of [1.42, -1.38]) {
    m.pushTaperedBox(-1.02, -0.82, axY - 0.45, axY + 0.45, 0.36, -0.99, -0.84, axY - 0.33, axY + 0.33, 0.74, C_TRIM, 0, C_TRIM, MAT_MATTE)
    m.pushTaperedBox(0.82, 1.02, axY - 0.45, axY + 0.45, 0.36, 0.84, 0.99, axY - 0.33, axY + 0.33, 0.74, C_TRIM, 0, C_TRIM, MAT_MATTE)
  }

  // Sculpted tapered lower coachwork loft from rear diffuser to front splitter
  m.pushLoftedProfile(
    [
      { y: -2.2, zMin: 0.38, zMax: 0.94, xMinHalf: 0.84, xMaxHalf: 0.88, xMidHalf: 0.93, roofInset: 0.06 },
      { y: -1.75, zMin: 0.36, zMax: 1.0, xMinHalf: 0.92, xMaxHalf: 0.94, xMidHalf: 0.99, roofInset: 0.04 },
      { y: 0.88, zMin: 0.36, zMax: 0.99, xMinHalf: 0.94, xMaxHalf: 0.93, xMidHalf: 0.98, roofInset: 0.05 },
      { y: 1.92, zMin: 0.36, zMax: 0.86, xMinHalf: 0.88, xMaxHalf: 0.84, xMidHalf: 0.92, roofInset: 0.08 },
      { y: 2.24, zMin: 0.38, zMax: 0.68, xMinHalf: 0.76, xMaxHalf: 0.72, xMidHalf: 0.81, roofInset: 0.1 },
    ],
    paintPrimary,
    paintDeep,
    MAT_PAINT,
  )

  // Muscular hood power domes
  m.pushTaperedBox(-0.62, -0.24, 0.92, 1.88, 0.84, -0.54, -0.28, 0.96, 1.76, 1.01, paintPrimary)
  m.pushTaperedBox(0.24, 0.62, 0.92, 1.88, 0.84, 0.28, 0.54, 0.96, 1.76, 1.01, paintPrimary)

  // Fastback glasshouse cabin + pearl white floating roof + dark panoramic glass sunroof
  m.pushTaperedBox(-0.85, 0.85, -1.74, 1.04, 0.96, -0.7, 0.7, -1.28, 0.32, 1.54, C_GLASS, 0.02, roofPearl, MAT_GLASS)
  m.pushBox(-0.56, 0.56, -0.84, 0.1, 1.535, 1.555, C_GLASS, 0.04, C_GLASS, MAT_GLASS)

  // Gloss pillars, chrome roof rails, rear aero spoiler & shark-fin antenna
  m.pushBox(-0.68, -0.62, -1.2, 0.3, 1.54, 1.6, C_CHROME)
  m.pushBox(0.62, 0.68, -1.2, 0.3, 1.54, 1.6, C_CHROME)
  m.pushTaperedBox(-0.68, 0.68, -1.42, -1.22, 1.5, -0.62, 0.62, -1.5, -1.3, 1.57, paintDeep)
  m.pushTaperedBox(-0.04, 0.04, -1.16, -0.94, 1.54, -0.02, 0.02, -1.14, -1.04, 1.69, paintPrimary)

  // Sleek body-colored wing mirrors with LED side repeaters
  m.pushBox(-1.14, -0.88, 0.62, 0.84, 0.95, 1.08, paintPrimary)
  m.pushBox(0.88, 1.14, 0.62, 0.84, 0.95, 1.08, paintPrimary)
  m.pushBox(-1.15, -0.96, 0.76, 0.85, 1.0, 1.04, [1, 0.74, 0.14, 1], 0.8, undefined, MAT_LIGHT)
  m.pushBox(0.96, 1.15, 0.76, 0.85, 1.0, 1.04, [1, 0.74, 0.14, 1], 0.8, undefined, MAT_LIGHT)

  // Chrome hexagonal grille + crisp projector LED headlamps
  m.pushBox(-0.48, 0.48, 2.2, 2.28, 0.44, 0.75, C_TRIM, 0, C_TRIM, MAT_MATTE)
  m.pushBox(-0.46, 0.46, 2.21, 2.29, 0.72, 0.76, C_CHROME)
  m.pushBox(-0.85, -0.49, 2.15, 2.27, 0.65, 0.78, C_HEADLIGHT, 1.0, C_HEADLIGHT, MAT_LIGHT)
  m.pushBox(0.49, 0.85, 2.15, 2.27, 0.65, 0.78, C_HEADLIGHT, 1.0, C_HEADLIGHT, MAT_LIGHT)

  // Connected 3D LED tail-light signature + reactive brake clusters + twin chrome exhausts
  m.pushBox(-0.86, 0.86, -2.23, -2.16, 0.78, 0.84, C_TAILLIGHT, 0.82, C_TAILLIGHT, MAT_BRAKE)
  m.pushBox(-0.86, -0.48, -2.24, -2.12, 0.69, 0.85, C_TAILLIGHT, 0.95, C_TAILLIGHT, MAT_BRAKE)
  m.pushBox(0.48, 0.86, -2.24, -2.12, 0.69, 0.85, C_TAILLIGHT, 0.95, C_TAILLIGHT, MAT_BRAKE)
  m.pushStrut([-0.58, -2.14, 0.29], [-0.58, -2.29, 0.29], 0.052, C_CHROME, 10)
  m.pushStrut([0.58, -2.14, 0.29], [0.58, -2.29, 0.29], 0.052, C_CHROME, 10)

  return m.build()
}

function buildMotorcycleMesh(): VehicleMeshData {
  const m = new MeshBuilder()
  const tankColor: RgbaColor = [0.08, 0.56, 0.42, 1]
  const jacketColor: RgbaColor = [0.14, 0.19, 0.25, 1]
  const helmetColor: RgbaColor = [0.96, 0.98, 0.97, 1]
  const frameDark: RgbaColor = [0.16, 0.19, 0.22, 1]
  const goldFork: RgbaColor = [0.85, 0.68, 0.24, 1]

  m.pushRealisticShadow(0.68, 1.48)
  m.pushHeadlightBeams(0.22, 0.92, 3.6)

  // Rotating multi-spoke alloy front & rear tires with red calipers
  m.pushWheelX(0, 0.88, 0.35, 0.35, 0.14, C_TIRE, C_ALLOY, 24, true)
  m.pushWheelX(0, -0.84, 0.35, 0.35, 0.19, C_TIRE, C_ALLOY, 24, true)

  // Front & rear mudguard fenders
  m.pushTaperedBox(-0.09, 0.09, 0.66, 1.1, 0.68, -0.07, 0.07, 0.72, 1.02, 0.74, frameDark, 0, frameDark, MAT_MATTE)
  m.pushTaperedBox(-0.1, 0.1, -1.16, -0.78, 0.7, -0.08, 0.08, -1.1, -0.82, 0.78, frameDark, 0, frameDark, MAT_MATTE)

  // Swingarm, alloy crankcase + dual stainless upswept exhaust cans
  m.pushStrut([0, -0.84, 0.35], [0, -0.08, 0.42], 0.06, frameDark, 8, 0, MAT_MATTE)
  m.pushBox(-0.19, 0.19, -0.26, 0.32, 0.32, 0.72, [0.3, 0.34, 0.38, 1])
  m.pushStrut([-0.23, 0.12, 0.36], [-0.26, -0.98, 0.57], 0.056, C_CHROME, 10)
  m.pushStrut([0.23, 0.12, 0.36], [0.26, -0.98, 0.57], 0.056, C_CHROME, 10)

  // USD gold forks, clip-on bars + bar-end mirrors
  m.pushStrut([-0.1, 0.88, 0.35], [-0.08, 0.44, 1.05], 0.048, goldFork)
  m.pushStrut([0.1, 0.88, 0.35], [0.08, 0.44, 1.05], 0.048, goldFork)
  m.pushStrut([-0.44, 0.42, 1.05], [0.44, 0.42, 1.05], 0.03, frameDark, 8, 0, MAT_MATTE)
  m.pushBox(-0.46, -0.34, 0.4, 0.48, 1.12, 1.18, frameDark, 0, frameDark, MAT_MATTE)
  m.pushBox(0.34, 0.46, 0.4, 0.48, 1.12, 1.18, frameDark, 0, frameDark, MAT_MATTE)

  // Sculpted fairing cowl + LED projector headlamp + aero windscreen + contoured tank & seat
  m.pushLoftedProfile(
    [
      { y: -0.94, zMin: 0.66, zMax: 0.85, xMinHalf: 0.08, xMaxHalf: 0.12, xMidHalf: 0.14 },
      { y: -0.18, zMin: 0.62, zMax: 0.84, xMinHalf: 0.14, xMaxHalf: 0.17, xMidHalf: 0.19 },
      { y: 0.22, zMin: 0.64, zMax: 0.99, xMinHalf: 0.17, xMaxHalf: 0.23, xMidHalf: 0.25 },
      { y: 0.56, zMin: 0.68, zMax: 0.97, xMinHalf: 0.14, xMaxHalf: 0.16, xMidHalf: 0.19 },
      { y: 0.8, zMin: 0.72, zMax: 0.94, xMinHalf: 0.09, xMaxHalf: 0.12, xMidHalf: 0.13 },
    ],
    tankColor,
    tankColor,
    MAT_PAINT,
  )
  m.pushBox(-0.11, 0.11, 0.74, 0.82, 0.8, 0.95, C_HEADLIGHT, 1.0, C_HEADLIGHT, MAT_LIGHT)
  m.pushTaperedBox(-0.14, 0.14, 0.48, 0.65, 0.98, -0.09, 0.09, 0.34, 0.46, 1.24, C_GLASS, 0.04, C_GLASS, MAT_GLASS)
  m.pushLoftedProfile(
    [
      { y: -0.84, zMin: 0.68, zMax: 0.86, xMinHalf: 0.1, xMaxHalf: 0.12 },
      { y: -0.06, zMin: 0.64, zMax: 0.83, xMinHalf: 0.15, xMaxHalf: 0.16 },
    ],
    frameDark,
    frameDark,
    MAT_MATTE,
  )
  m.pushBox(-0.1, 0.1, -0.96, -0.84, 0.76, 0.85, C_TAILLIGHT, 0.96, C_TAILLIGHT, MAT_BRAKE)

  // Full-gear rider: contoured knees, rounded armored jacket shoulders, gauntlets & smooth aero helmet
  m.pushStrut([-0.16, -0.26, 0.78], [-0.21, -0.02, 0.42], 0.078, [0.12, 0.16, 0.22, 1], 10, 0, MAT_MATTE)
  m.pushStrut([0.16, -0.26, 0.78], [0.21, -0.02, 0.42], 0.078, [0.12, 0.16, 0.22, 1], 10, 0, MAT_MATTE)
  m.pushLoftedProfile(
    [
      { y: -0.38, zMin: 0.8, zMax: 1.06, xMinHalf: 0.17, xMaxHalf: 0.22, xMidHalf: 0.24 },
      { y: -0.14, zMin: 0.82, zMax: 1.27, xMinHalf: 0.19, xMaxHalf: 0.24, xMidHalf: 0.27 },
      { y: 0.12, zMin: 0.88, zMax: 1.29, xMinHalf: 0.17, xMaxHalf: 0.22, xMidHalf: 0.25 },
    ],
    jacketColor,
    tankColor,
    MAT_PAINT,
  )
  m.pushEllipsoid(-0.24, 0.0, 1.22, 0.09, 0.1, 0.09, tankColor, MAT_PAINT)
  m.pushEllipsoid(0.24, 0.0, 1.22, 0.09, 0.1, 0.09, tankColor, MAT_PAINT)
  m.pushStrut([-0.24, 0.06, 1.22], [-0.41, 0.42, 1.05], 0.056, jacketColor, 10)
  m.pushStrut([0.24, 0.06, 1.22], [0.41, 0.42, 1.05], 0.056, jacketColor, 10)
  // Smooth spherical/ellipsoid gloss full-face helmet + curved dark visor wrap
  m.pushEllipsoid(0, 0.06, 1.44, 0.145, 0.175, 0.155, helmetColor, MAT_PAINT)
  m.pushEllipsoid(0, 0.14, 1.44, 0.126, 0.115, 0.072, C_GLASS, MAT_GLASS, 0.04)

  return m.build()
}

function buildBicycleMesh(): VehicleMeshData {
  const m = new MeshBuilder()
  const frameColor: RgbaColor = [0.04, 0.66, 0.66, 1]
  const jerseyColor: RgbaColor = [0.96, 0.62, 0.09, 1]
  const shortColor: RgbaColor = [0.13, 0.16, 0.2, 1]
  const helmetColor: RgbaColor = [0.95, 0.98, 0.97, 1]

  m.pushRealisticShadow(0.56, 1.24)
  m.pushHeadlightBeams(0.12, 0.7, 2.2)

  // Rotating narrow deep-section road wheels
  m.pushWheelX(0, 0.66, 0.36, 0.36, 0.065, C_TIRE, C_ALLOY, 24, true)
  m.pushWheelX(0, -0.64, 0.36, 0.36, 0.065, C_TIRE, C_ALLOY, 24, true)

  const crank: Vec3 = [0, -0.06, 0.33]
  const seatTop: Vec3 = [0, -0.22, 0.9]
  const headTop: Vec3 = [0, 0.44, 0.88]
  const headBot: Vec3 = [0, 0.48, 0.74]
  const rearAxle: Vec3 = [0, -0.64, 0.36]
  const frontAxle: Vec3 = [0, 0.66, 0.36]

  m.pushStrut(crank, seatTop, 0.025, frameColor)
  m.pushStrut(seatTop, headTop, 0.024, frameColor)
  m.pushStrut(crank, headBot, 0.028, frameColor)
  m.pushStrut(headBot, headTop, 0.028, frameColor)
  m.pushStrut(crank, rearAxle, 0.02, frameColor)
  m.pushStrut(seatTop, rearAxle, 0.018, frameColor)
  m.pushStrut(headBot, frontAxle, 0.024, frameColor)
  m.pushStrut([0, 0.44, 0.88], [0, 0.46, 1.02], 0.02, C_CHROME)
  m.pushStrut([-0.34, 0.46, 1.02], [0.34, 0.46, 1.02], 0.024, shortColor, 8, 0, MAT_MATTE)

  m.pushBox(-0.04, 0.04, 0.47, 0.54, 0.99, 1.06, C_HEADLIGHT, 1.0, C_HEADLIGHT, MAT_LIGHT)
  m.pushBox(-0.04, 0.04, -0.35, -0.28, 0.84, 0.91, C_TAILLIGHT, 0.95, C_TAILLIGHT, MAT_BRAKE)

  // Aero cyclist
  m.pushBox(-0.08, 0.08, -0.31, -0.14, 0.9, 0.96, shortColor, 0, shortColor, MAT_MATTE)
  m.pushStrut([-0.1, -0.2, 0.96], [-0.12, -0.02, 0.41], 0.056, shortColor, 8, 0, MAT_MATTE)
  m.pushStrut([0.1, -0.2, 0.96], [0.12, -0.02, 0.25], 0.056, shortColor, 8, 0, MAT_MATTE)
  m.pushLoftedProfile(
    [
      { y: -0.3, zMin: 0.96, zMax: 1.15, xMinHalf: 0.15, xMaxHalf: 0.18, xMidHalf: 0.2 },
      { y: 0.18, zMin: 1.04, zMax: 1.38, xMinHalf: 0.16, xMaxHalf: 0.2, xMidHalf: 0.22 },
    ],
    jerseyColor,
    jerseyColor,
    MAT_PAINT,
  )
  m.pushStrut([-0.18, 0.16, 1.34], [-0.32, 0.46, 1.02], 0.044, jerseyColor, 10)
  m.pushStrut([0.18, 0.16, 1.34], [0.32, 0.46, 1.02], 0.044, jerseyColor, 10)
  m.pushEllipsoid(0, 0.17, 1.51, 0.115, 0.145, 0.12, helmetColor, MAT_PAINT)

  return m.build()
}

function buildTruckMesh(): VehicleMeshData {
  const m = new MeshBuilder()
  const cabColor: RgbaColor = [0.08, 0.5, 0.38, 1]
  const cargoWhite: RgbaColor = [0.94, 0.96, 0.95, 1]
  const stripeAmber: RgbaColor = [0.92, 0.58, 0.12, 1]
  const roofAmber: RgbaColor = [1.0, 0.72, 0.18, 1]

  m.pushRealisticShadow(1.56, 3.92)
  m.pushHeadlightBeams(0.84, 3.46, 5.4)

  // 6 heavy rotating tires with alloys & brake calipers
  for (const axY of [2.38, -1.55, -2.72]) {
    m.pushWheelX(-1.06, axY, 0.48, 0.48, 0.28, C_TIRE, C_ALLOY, 24, true)
    m.pushWheelX(1.06, axY, 0.48, 0.48, 0.28, C_TIRE, C_ALLOY, 24, true)
  }

  // Fuel tanks, chassis rails & front bumper
  m.pushBox(-1.14, -0.88, -0.65, 0.85, 0.46, 0.82, C_CHROME)
  m.pushBox(0.88, 1.14, -0.65, 0.85, 0.46, 0.82, C_CHROME)
  m.pushBox(-0.98, 0.98, -3.55, 3.35, 0.42, 0.78, C_TRIM, 0, C_TRIM, MAT_MATTE)
  m.pushBox(-1.2, 1.2, 3.24, 3.48, 0.42, 0.74, C_CHROME)

  // Cab-over aero sleeper cab + recessed tinted glass + beacons + mirrors
  m.pushTaperedBox(-1.16, 1.16, 1.25, 3.4, 0.72, -1.1, 1.1, 1.3, 3.25, 2.68, cabColor)
  m.pushTaperedBox(-1.04, 1.04, 2.82, 3.35, 1.62, -0.98, 0.98, 2.7, 3.2, 2.48, C_GLASS, 0.03, C_GLASS, MAT_GLASS)
  m.pushTaperedBox(-1.02, 1.02, 1.32, 2.85, 2.68, -0.9, 0.9, 1.32, 2.25, 3.16, cabColor)
  m.pushBox(-0.8, -0.58, 2.7, 2.86, 2.69, 2.8, roofAmber, 0.92, roofAmber, MAT_LIGHT)
  m.pushBox(0.58, 0.8, 2.7, 2.86, 2.69, 2.8, roofAmber, 0.92, roofAmber, MAT_LIGHT)
  m.pushBox(-1.35, -1.14, 2.75, 2.95, 1.75, 2.28, C_TRIM, 0, C_TRIM, MAT_MATTE)
  m.pushBox(1.14, 1.35, 2.75, 2.95, 1.75, 2.28, C_TRIM, 0, C_TRIM, MAT_MATTE)

  // Grille & twin headlamps
  m.pushBox(-0.64, 0.64, 3.32, 3.42, 0.86, 1.5, C_TRIM, 0, C_TRIM, MAT_MATTE)
  m.pushBox(-0.56, 0.56, 3.35, 3.44, 1.12, 1.2, C_CHROME)
  m.pushBox(-1.1, -0.68, 3.32, 3.44, 0.82, 1.06, C_HEADLIGHT, 1.0, C_HEADLIGHT, MAT_LIGHT)
  m.pushBox(0.68, 1.1, 3.32, 3.44, 0.82, 1.06, C_HEADLIGHT, 1.0, C_HEADLIGHT, MAT_LIGHT)

  // Corrugated insulated container + reactive rear brake bars
  m.pushBox(-1.18, 1.18, -3.55, 1.05, 0.8, 1.25, cabColor)
  m.pushBox(-1.18, 1.18, -3.55, 1.05, 1.25, 1.42, stripeAmber)
  m.pushBox(-1.18, 1.18, -3.55, 1.05, 1.42, 3.24, cargoWhite)
  for (const ribY of [-3.1, -2.0, -0.9, 0.2]) {
    m.pushBox(-1.21, -1.18, ribY, ribY + 0.08, 1.45, 3.2, [0.82, 0.86, 0.85, 1])
    m.pushBox(1.18, 1.21, ribY, ribY + 0.08, 1.45, 3.2, [0.82, 0.86, 0.85, 1])
  }
  m.pushBox(-1.1, -0.62, -3.59, -3.5, 0.85, 1.08, C_TAILLIGHT, 0.95, C_TAILLIGHT, MAT_BRAKE)
  m.pushBox(0.62, 1.1, -3.59, -3.5, 0.85, 1.08, C_TAILLIGHT, 0.95, C_TAILLIGHT, MAT_BRAKE)

  return m.build()
}

const MESH_CACHE = new Map<SupportedRouteVehicle, VehicleMeshData>()

export function getVehicleMeshData(
  vehicleType: SupportedRouteVehicle,
): VehicleMeshData {
  const existing = MESH_CACHE.get(vehicleType)
  if (existing) {
    return existing
  }

  let built: VehicleMeshData
  switch (vehicleType) {
    case 'motorcycle':
      built = buildMotorcycleMesh()
      break
    case 'bicycle':
      built = buildBicycleMesh()
      break
    case 'truck':
      built = buildTruckMesh()
      break
    case 'car':
    default:
      built = buildCarMesh()
      break
  }

  MESH_CACHE.set(vehicleType, built)
  return built
}
