import { useEffect } from 'react'
import type { RefObject } from 'react'
import { MercatorCoordinate } from 'maplibre-gl'
import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  Map as MapLibreMap,
} from 'maplibre-gl'
import type { RouteResponse } from '@raasta/shared-types'
import type { SupportedRouteVehicle } from '../../hooks/useRouteCalculation'
import { buildFlyoverStructuresForRoute } from '../../utils/flyover3DMesh'
import { getVehicleMeshData } from '../../utils/vehicle3DMesh'

export const VEHICLE_3D_LAYER_ID = 'raasta-3d-vehicle-layer'
const FLOATS_PER_VERTEX = 14
const BYTES_PER_FLOAT = 4
const STRIDE_BYTES = FLOATS_PER_VERTEX * BYTES_PER_FLOAT

const LANE_AND_RIBBON_LAYER_PREFIXES = [
  'raasta-alt-routes',
  'raasta-active-route',
  'raasta-access-connectors',
  'raasta-traffic-',
  'raasta-flyover-deck',
  'raasta-flyover-slip',
  'raasta-flyover-avoid',
  'raasta-timeline-',
]

export interface VehiclePose {
  visible: boolean
  longitude: number
  latitude: number
  bearingDeg: number
  rollDeg: number
  pitchDeg?: number
  elevationMeters?: number
  brakeIntensity?: number
  speedKmh: number
  sizeScale: number
  vehicleType: SupportedRouteVehicle
  isMoving: boolean
  /** Optional RGB body paint tint [0..1, 0..1, 0..1] for diverse NPC vehicles */
  tintRgb?: [number, number, number]
}

interface Vehicle3DLayerProps {
  mapRef: RefObject<MapLibreMap | null>
  isStyleReady: boolean
  styleRevision: number
  poseRef: RefObject<VehiclePose>
  npcPosesRef?: RefObject<VehiclePose[]>
  activeRoute?: RouteResponse | null
}

interface CompiledGpuMesh {
  buffer: WebGLBuffer
  vertexCount: number
}

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

in vec3 a_pos;
in vec3 a_normal;
in vec4 a_color;
in float a_emissive;
in float a_matFlag;
in vec2 a_axleYZ;

uniform mat4 u_mvpMatrix;
uniform float u_cosHeading;
uniform float u_sinHeading;
uniform float u_cosRoll;
uniform float u_sinRoll;
uniform float u_cosPitch;
uniform float u_sinPitch;
uniform float u_wheelAngleRad;
uniform vec3 u_tintColor;
uniform float u_useTint;

out vec3 v_worldNormal;
out vec4 v_color;
out float v_emissive;
out float v_matFlag;
out float v_localZ;

void main() {
  vec3 pos = a_pos;
  vec3 nrm = a_normal;

  if (a_matFlag > 5.5) {
    float cw = cos(u_wheelAngleRad);
    float sw = sin(u_wheelAngleRad);
    float dy = pos.y - a_axleYZ.x;
    float dz = pos.z - a_axleYZ.y;
    pos.y = a_axleYZ.x + dy * cw + dz * sw;
    pos.z = a_axleYZ.y - dy * sw + dz * cw;

    float nyRot = nrm.y * cw + nrm.z * sw;
    float nzRot = -nrm.y * sw + nrm.z * cw;
    nrm.y = nyRot;
    nrm.z = nzRot;
  }

  if (a_matFlag < 2.5 || a_matFlag > 3.5) {
    float pyPitch = pos.y * u_cosPitch - pos.z * u_sinPitch;
    float pzPitch = pos.y * u_sinPitch + pos.z * u_cosPitch;
    pos.y = pyPitch;
    pos.z = pzPitch;

    float nyPitch = nrm.y * u_cosPitch - nrm.z * u_sinPitch;
    float nzPitch = nrm.y * u_sinPitch + nrm.z * u_cosPitch;
    nrm.y = nyPitch;
    nrm.z = nzPitch;
  }

  gl_Position = u_mvpMatrix * vec4(pos, 1.0);

  float rx = nrm.x * u_cosRoll + nrm.z * u_sinRoll;
  float rz = -nrm.x * u_sinRoll + nrm.z * u_cosRoll;
  float nx = rx * u_cosHeading + nrm.y * u_sinHeading;
  float ny = -rx * u_sinHeading + nrm.y * u_cosHeading;
  v_worldNormal = normalize(vec3(nx, ny, rz));

  vec3 baseRgb = a_color.rgb;
  // Tint primary coachwork paint on ambient NPC traffic without altering glass/chrome/lights
  if (u_useTint > 0.5 && a_matFlag < 0.5 && a_color.g > 0.25 && a_color.b < 0.72) {
    baseRgb = u_tintColor;
  }

  v_color = vec4(baseRgb, a_color.a);
  v_emissive = a_emissive;
  v_matFlag = a_matFlag;
  v_localZ = pos.z;
}
`

const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

in vec3 v_worldNormal;
in vec4 v_color;
in float v_emissive;
in float v_matFlag;
in float v_localZ;

uniform vec3 u_viewDir;
uniform float u_brakeGlow;

out vec4 outColor;

void main() {
  if (v_matFlag > 2.5 && v_matFlag < 3.5) {
    outColor = v_color;
    return;
  }

  vec3 n = normalize(v_worldNormal);
  vec3 viewVec = normalize(u_viewDir);
  vec3 sunDir = normalize(vec3(0.42, 0.36, 0.84));
  vec3 fillDir = normalize(vec3(-0.55, -0.45, 0.58));

  float keyLight = max(dot(n, sunDir), 0.0);
  float backFill = abs(dot(n, sunDir)) * 0.22;
  float skyFill = abs(dot(n, fillDir)) * 0.34;
  float aoFactor = clamp(0.68 + v_localZ * 0.24, 0.68, 1.04);

  vec3 halfVec = normalize(sunDir + viewVec);
  float ndotv = clamp(abs(dot(n, viewVec)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 3.2);

  float specPower = 30.0;
  float specGain = 0.26;
  float clearcoatGain = 0.16;

  if (v_matFlag > 0.5 && v_matFlag < 1.5) {
    specPower = 64.0;
    specGain = 0.55;
    clearcoatGain = 0.42;
  } else if (v_matFlag > 1.5 && v_matFlag < 2.5) {
    specPower = 12.0;
    specGain = 0.05;
    clearcoatGain = 0.02;
  } else if (v_matFlag > 3.5 && v_matFlag < 4.5) {
    float brakeBoost = 0.65 + u_brakeGlow * 0.95;
    vec3 brakeRgb = clamp(v_color.rgb * (0.85 + brakeBoost) + vec3(0.35 * u_brakeGlow, 0.02, 0.02), 0.0, 1.0);
    outColor = vec4(brakeRgb, v_color.a);
    return;
  } else if (v_matFlag > 4.5 && v_matFlag < 5.5) {
    vec3 glowRgb = clamp(v_color.rgb * (0.9 + v_emissive * 0.65), 0.0, 1.0);
    outColor = vec4(glowRgb, v_color.a);
    return;
  }

  float spec = pow(max(abs(dot(n, halfVec)), 0.0), specPower) * specGain;
  float diffuse = clamp(0.42 + keyLight * 0.68 + backFill + skyFill, 0.0, 1.42) * aoFactor;
  vec3 skyTint = vec3(0.76, 0.88, 0.96);
  vec3 litRgb = clamp(
    v_color.rgb * diffuse + vec3(0.98, 0.99, 1.0) * spec + skyTint * (fresnel * clearcoatGain),
    0.0,
    1.0
  );
  outColor = vec4(litRgb, v_color.a);
}
`

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) {
    throw new Error('Failed to create WebGL shader handle.')
  }
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? 'Unknown GLSL compile error'
    gl.deleteShader(shader)
    throw new Error(info)
  }
  return shader
}

function writeDoublePrecisionMvp(
  out: Float32Array,
  projMat: ArrayLike<number>,
  mx: number,
  my: number,
  mz: number,
  scale: number,
  cosH: number,
  sinH: number,
  cosRoll: number,
  sinRoll: number,
): void {
  const c0x = cosH * cosRoll * scale
  const c0y = sinH * cosRoll * scale
  const c0z = -sinRoll * scale

  const c1x = sinH * scale
  const c1y = -cosH * scale

  const c2x = cosH * sinRoll * scale
  const c2y = sinH * sinRoll * scale
  const c2z = cosRoll * scale

  for (let row = 0; row < 4; row += 1) {
    out[row] =
      projMat[row]! * c0x + projMat[4 + row]! * c0y + projMat[8 + row]! * c0z
    out[4 + row] = projMat[row]! * c1x + projMat[4 + row]! * c1y
    out[8 + row] =
      projMat[row]! * c2x + projMat[4 + row]! * c2y + projMat[8 + row]! * c2z
    out[12 + row] =
      projMat[row]! * mx +
      projMat[4 + row]! * my +
      projMat[8 + row]! * mz +
      projMat[12 + row]!
  }
}

function writeStaticWorldMvp(
  out: Float32Array,
  projMat: ArrayLike<number>,
  mx: number,
  my: number,
  mz: number,
  meterScale: number,
): void {
  for (let row = 0; row < 4; row += 1) {
    out[row] = projMat[row]! * meterScale
    out[4 + row] = projMat[4 + row]! * meterScale
    out[8 + row] = projMat[8 + row]! * meterScale
    out[12 + row] =
      projMat[row]! * mx +
      projMat[4 + row]! * my +
      projMat[8 + row]! * mz +
      projMat[12 + row]!
  }
}

function computeAdaptiveScaleMultiplier(
  zoom: number,
  userScaleMultiplier: number,
): number {
  const clampedScale = Math.max(0.6, Math.min(2.6, userScaleMultiplier))
  const zoomBase =
    zoom >= 17.0
      ? Math.max(1.05, 2.85 * Math.pow(0.76, zoom - 17.0))
      : Math.min(320, 2.85 * Math.pow(1.74, 17.0 - zoom))
  return zoomBase * clampedScale
}

/** Ensures our 3D vehicles always render strictly above all route, traffic & flyover lane ribbons. */
function ensureVehicleLayerAboveLanes(map: MapLibreMap): void {
  try {
    const layers = map.getStyle()?.layers
    if (!layers || !map.getLayer(VEHICLE_3D_LAYER_ID)) return

    let vehIdx = -1
    let maxLaneIdx = -1
    for (let i = 0; i < layers.length; i += 1) {
      const id = layers[i]!.id
      if (id === VEHICLE_3D_LAYER_ID) vehIdx = i
      if (LANE_AND_RIBBON_LAYER_PREFIXES.some((p) => id.startsWith(p))) {
        maxLaneIdx = i
      }
    }

    if (vehIdx !== -1 && maxLaneIdx > vehIdx) {
      // Find first POI/flyover text symbol pin layer after lane ribbons so pins float gracefully over cars,
      // or place at the top if none sit above lanes.
      let beforePinId: string | undefined
      for (let i = maxLaneIdx + 1; i < layers.length; i += 1) {
        const lid = layers[i]!.id
        if (
          lid.startsWith('raasta-flyover-pin') ||
          lid.startsWith('raasta-roadside-poi')
        ) {
          beforePinId = lid
          break
        }
      }
      map.moveLayer(VEHICLE_3D_LAYER_ID, beforePinId)
    }
  } catch {
    // Ignore transient style swaps
  }
}

export function Vehicle3DLayer({
  mapRef,
  isStyleReady,
  styleRevision,
  poseRef,
  npcPosesRef,
  activeRoute = null,
}: Vehicle3DLayerProps) {
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isStyleReady) {
      return
    }

    let program: WebGLProgram | null = null
    let vao: WebGLVertexArrayObject | null = null
    const gpuMeshes = new Map<SupportedRouteVehicle, CompiledGpuMesh>()
    let flyoverGpu: {
      buffer: WebGLBuffer
      vertexCount: number
      refLng: number
      refLat: number
    } | null = null
    const mvpScratch = new Float32Array(16)
    let heroWheelAngleRad = 0
    let npcWheelAngleRad = 0
    let lastFrameTimeMs = performance.now()

    let aPosLoc = -1
    let aNormalLoc = -1
    let aColorLoc = -1
    let aEmissiveLoc = -1
    let aMatFlagLoc = -1
    let aAxleYZLoc = -1

    let uMvpLoc: WebGLUniformLocation | null = null
    let uCosLoc: WebGLUniformLocation | null = null
    let uSinLoc: WebGLUniformLocation | null = null
    let uCosRollLoc: WebGLUniformLocation | null = null
    let uSinRollLoc: WebGLUniformLocation | null = null
    let uCosPitchLoc: WebGLUniformLocation | null = null
    let uSinPitchLoc: WebGLUniformLocation | null = null
    let uWheelAngleLoc: WebGLUniformLocation | null = null
    let uTintColorLoc: WebGLUniformLocation | null = null
    let uUseTintLoc: WebGLUniformLocation | null = null
    let uViewDirLoc: WebGLUniformLocation | null = null
    let uBrakeGlowLoc: WebGLUniformLocation | null = null

    const uploadVehicleMesh = (
      gl: WebGL2RenderingContext,
      kind: SupportedRouteVehicle,
    ): CompiledGpuMesh | null => {
      const meshData = getVehicleMeshData(kind)
      const buffer = gl.createBuffer()
      if (!buffer) return null
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, meshData.vertices, gl.STATIC_DRAW)
      const entry = { buffer, vertexCount: meshData.vertexCount }
      gpuMeshes.set(kind, entry)
      return entry
    }

    const bindMeshAttributes = (gl2: WebGL2RenderingContext, mesh: CompiledGpuMesh) => {
      gl2.bindBuffer(gl2.ARRAY_BUFFER, mesh.buffer)
      gl2.enableVertexAttribArray(aPosLoc)
      gl2.vertexAttribPointer(aPosLoc, 3, gl2.FLOAT, false, STRIDE_BYTES, 0)
      gl2.enableVertexAttribArray(aNormalLoc)
      gl2.vertexAttribPointer(aNormalLoc, 3, gl2.FLOAT, false, STRIDE_BYTES, 3 * BYTES_PER_FLOAT)
      gl2.enableVertexAttribArray(aColorLoc)
      gl2.vertexAttribPointer(aColorLoc, 4, gl2.FLOAT, false, STRIDE_BYTES, 6 * BYTES_PER_FLOAT)
      gl2.enableVertexAttribArray(aEmissiveLoc)
      gl2.vertexAttribPointer(aEmissiveLoc, 1, gl2.FLOAT, false, STRIDE_BYTES, 10 * BYTES_PER_FLOAT)
      if (aMatFlagLoc >= 0) {
        gl2.enableVertexAttribArray(aMatFlagLoc)
        gl2.vertexAttribPointer(aMatFlagLoc, 1, gl2.FLOAT, false, STRIDE_BYTES, 11 * BYTES_PER_FLOAT)
      }
      if (aAxleYZLoc >= 0) {
        gl2.enableVertexAttribArray(aAxleYZLoc)
        gl2.vertexAttribPointer(aAxleYZLoc, 2, gl2.FLOAT, false, STRIDE_BYTES, 12 * BYTES_PER_FLOAT)
      }
    }

    const drawSingleVehicle = (
      gl2: WebGL2RenderingContext,
      options: CustomRenderMethodInput,
      pose: VehiclePose,
      zoom: number,
      nowMs: number,
      wheelRad: number,
    ) => {
      const mesh =
        gpuMeshes.get(pose.vehicleType) ?? uploadVehicleMesh(gl2, pose.vehicleType)
      if (!mesh) return

      const terrainAlt =
        typeof map.queryTerrainElevation === 'function'
          ? (map.queryTerrainElevation([pose.longitude, pose.latitude]) ?? 0)
          : 0

      const merc = MercatorCoordinate.fromLngLat(
        [pose.longitude, pose.latitude],
        terrainAlt + (pose.elevationMeters ?? 0),
      )

      const scale =
        merc.meterInMercatorCoordinateUnits() *
        computeAdaptiveScaleMultiplier(zoom, pose.sizeScale)

      const speedNorm = Math.min(1, pose.speedKmh / 65)
      const bounceMeters = pose.isMoving
        ? (0.014 + speedNorm * 0.02) * Math.sin(nowMs * 0.015 + pose.longitude * 50)
        : 0
      // Lift cleanly (+0.08m scaled) above flat asphalt lane/traffic ribbons or concrete deck
      const mz = merc.z + (0.08 + bounceMeters) * merc.meterInMercatorCoordinateUnits()

      const hRad = (pose.bearingDeg * Math.PI) / 180
      const cosH = Math.cos(hRad)
      const sinH = Math.sin(hRad)

      const rRad = (pose.rollDeg * Math.PI) / 180
      const cosRoll = Math.cos(rRad)
      const sinRoll = Math.sin(rRad)

      const pRad = ((pose.pitchDeg ?? 0) * Math.PI) / 180
      const cosPitch = Math.cos(pRad)
      const sinPitch = Math.sin(pRad)

      writeDoublePrecisionMvp(
        mvpScratch,
        options.defaultProjectionData.mainMatrix,
        merc.x,
        merc.y,
        mz,
        scale,
        cosH,
        sinH,
        cosRoll,
        sinRoll,
      )

      bindMeshAttributes(gl2, mesh)

      gl2.uniformMatrix4fv(uMvpLoc, false, mvpScratch)
      gl2.uniform1f(uCosLoc, cosH)
      gl2.uniform1f(uSinLoc, sinH)
      gl2.uniform1f(uCosRollLoc, cosRoll)
      gl2.uniform1f(uSinRollLoc, sinRoll)
      if (uCosPitchLoc) gl2.uniform1f(uCosPitchLoc, cosPitch)
      if (uSinPitchLoc) gl2.uniform1f(uSinPitchLoc, sinPitch)
      if (uWheelAngleLoc) gl2.uniform1f(uWheelAngleLoc, wheelRad)
      if (uBrakeGlowLoc) {
        const fallbackBrake = !pose.isMoving || pose.speedKmh < 2 ? 0.85 : 0.08
        gl2.uniform1f(uBrakeGlowLoc, pose.brakeIntensity ?? fallbackBrake)
      }
      if (uUseTintLoc && uTintColorLoc) {
        if (pose.tintRgb) {
          gl2.uniform1f(uUseTintLoc, 1.0)
          gl2.uniform3f(uTintColorLoc, pose.tintRgb[0], pose.tintRgb[1], pose.tintRgb[2])
        } else {
          gl2.uniform1f(uUseTintLoc, 0.0)
          gl2.uniform3f(uTintColorLoc, 1.0, 1.0, 1.0)
        }
      }

      gl2.drawArrays(gl2.TRIANGLES, 0, mesh.vertexCount)
    }

    const customLayer: CustomLayerInterface = {
      id: VEHICLE_3D_LAYER_ID,
      type: 'custom',
      renderingMode: '3d',

      onAdd(_mapInstance, gl) {
        const gl2 = gl as WebGL2RenderingContext
        const vs = compileShader(gl2, gl2.VERTEX_SHADER, VERTEX_SHADER_SRC)
        const fs = compileShader(gl2, gl2.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC)

        program = gl2.createProgram()
        if (!program) {
          gl2.deleteShader(vs)
          gl2.deleteShader(fs)
          return
        }
        gl2.attachShader(program, vs)
        gl2.attachShader(program, fs)
        gl2.linkProgram(program)
        gl2.deleteShader(vs)
        gl2.deleteShader(fs)

        if (!gl2.getProgramParameter(program, gl2.LINK_STATUS)) {
          gl2.deleteProgram(program)
          program = null
          return
        }

        aPosLoc = gl2.getAttribLocation(program, 'a_pos')
        aNormalLoc = gl2.getAttribLocation(program, 'a_normal')
        aColorLoc = gl2.getAttribLocation(program, 'a_color')
        aEmissiveLoc = gl2.getAttribLocation(program, 'a_emissive')
        aMatFlagLoc = gl2.getAttribLocation(program, 'a_matFlag')
        aAxleYZLoc = gl2.getAttribLocation(program, 'a_axleYZ')

        uMvpLoc = gl2.getUniformLocation(program, 'u_mvpMatrix')
        uCosLoc = gl2.getUniformLocation(program, 'u_cosHeading')
        uSinLoc = gl2.getUniformLocation(program, 'u_sinHeading')
        uCosRollLoc = gl2.getUniformLocation(program, 'u_cosRoll')
        uSinRollLoc = gl2.getUniformLocation(program, 'u_sinRoll')
        uCosPitchLoc = gl2.getUniformLocation(program, 'u_cosPitch')
        uSinPitchLoc = gl2.getUniformLocation(program, 'u_sinPitch')
        uWheelAngleLoc = gl2.getUniformLocation(program, 'u_wheelAngleRad')
        uTintColorLoc = gl2.getUniformLocation(program, 'u_tintColor')
        uUseTintLoc = gl2.getUniformLocation(program, 'u_useTint')
        uViewDirLoc = gl2.getUniformLocation(program, 'u_viewDir')
        uBrakeGlowLoc = gl2.getUniformLocation(program, 'u_brakeGlow')

        vao = gl2.createVertexArray()
        for (const kind of ['car', 'motorcycle', 'bicycle', 'truck'] as const) {
          uploadVehicleMesh(gl2, kind)
        }
        const flyCpu = buildFlyoverStructuresForRoute(activeRoute)
        if (flyCpu && flyCpu.vertexCount > 0) {
          const buf = gl2.createBuffer()
          if (buf) {
            gl2.bindBuffer(gl2.ARRAY_BUFFER, buf)
            gl2.bufferData(gl2.ARRAY_BUFFER, flyCpu.vertices, gl2.STATIC_DRAW)
            flyoverGpu = {
              buffer: buf,
              vertexCount: flyCpu.vertexCount,
              refLng: flyCpu.refLng,
              refLat: flyCpu.refLat,
            }
          }
        }
      },

      render(gl, options: CustomRenderMethodInput) {
        const heroPose = poseRef.current
        const npcPoses = npcPosesRef?.current ?? []
        let hasVisibleNpc = false
        for (let i = 0; i < npcPoses.length; i += 1) {
          if (npcPoses[i]!.visible) {
            hasVisibleNpc = true
            break
          }
        }
        const zoom = map.getZoom()
        const pitch = map.getPitch()
        const drawFlyover3D =
          flyoverGpu !== null && zoom >= 12.6 && pitch >= 5

        if ((!heroPose || !heroPose.visible) && !hasVisibleNpc && !drawFlyover3D) {
          return
        }
        if (!program || !uMvpLoc) return

        const nowMs = performance.now()
        const dtSec = Math.min(0.1, Math.max(0.001, (nowMs - lastFrameTimeMs) / 1000))
        lastFrameTimeMs = nowMs

        if (heroPose?.visible && heroPose.isMoving && heroPose.speedKmh > 0.4) {
          const speedMps = heroPose.speedKmh / 3.6
          const wheelR = heroPose.vehicleType === 'truck' ? 0.48 : 0.36
          heroWheelAngleRad =
            (heroWheelAngleRad + (speedMps / wheelR) * dtSec * 0.55) % (Math.PI * 200)
        }
        if (hasVisibleNpc) {
          npcWheelAngleRad = (npcWheelAngleRad + 12 * dtSec) % (Math.PI * 200)
        }

        const gl2 = gl as WebGL2RenderingContext
        gl2.useProgram(program)
        if (vao) {
          gl2.bindVertexArray(vao)
        }

        if (uViewDirLoc) {
          const camBearingRad = (map.getBearing() * Math.PI) / 180
          const camPitchRad = (Math.min(85, pitch) * Math.PI) / 180
          gl2.uniform3f(
            uViewDirLoc,
            -Math.sin(camBearingRad) * Math.sin(camPitchRad),
            -Math.cos(camBearingRad) * Math.sin(camPitchRad),
            Math.max(0.2, Math.cos(camPitchRad)),
          )
        }

        gl2.enable(gl2.DEPTH_TEST)
        gl2.depthFunc(gl2.LEQUAL)
        gl2.depthMask(true)
        gl2.disable(gl2.CULL_FACE)
        gl2.enable(gl2.BLEND)
        gl2.blendFuncSeparate(
          gl2.SRC_ALPHA,
          gl2.ONE_MINUS_SRC_ALPHA,
          gl2.ONE,
          gl2.ONE_MINUS_SRC_ALPHA,
        )

        // 0. Architectural 3D Flyover Decks, Ramps, Concrete Piers & Underpass Portals
        if (drawFlyover3D && flyoverGpu) {
          const terrainRefAlt =
            typeof map.queryTerrainElevation === 'function'
              ? (map.queryTerrainElevation([flyoverGpu.refLng, flyoverGpu.refLat]) ?? 0)
              : 0
          const mercRef = MercatorCoordinate.fromLngLat(
            [flyoverGpu.refLng, flyoverGpu.refLat],
            terrainRefAlt,
          )
          const meterUnit = mercRef.meterInMercatorCoordinateUnits()
          writeStaticWorldMvp(
            mvpScratch,
            options.defaultProjectionData.mainMatrix,
            mercRef.x,
            mercRef.y,
            mercRef.z,
            meterUnit,
          )
          bindMeshAttributes(gl2, {
            buffer: flyoverGpu.buffer,
            vertexCount: flyoverGpu.vertexCount,
          })
          gl2.uniformMatrix4fv(uMvpLoc, false, mvpScratch)
          gl2.uniform1f(uCosLoc, 1.0)
          gl2.uniform1f(uSinLoc, 0.0)
          gl2.uniform1f(uCosRollLoc, 1.0)
          gl2.uniform1f(uSinRollLoc, 0.0)
          if (uCosPitchLoc) gl2.uniform1f(uCosPitchLoc, 1.0)
          if (uSinPitchLoc) gl2.uniform1f(uSinPitchLoc, 0.0)
          if (uWheelAngleLoc) gl2.uniform1f(uWheelAngleLoc, 0.0)
          if (uBrakeGlowLoc) gl2.uniform1f(uBrakeGlowLoc, 0.1)
          if (uUseTintLoc) gl2.uniform1f(uUseTintLoc, 0.0)
          if (uTintColorLoc) gl2.uniform3f(uTintColorLoc, 1.0, 1.0, 1.0)
          gl2.drawArrays(gl2.TRIANGLES, 0, flyoverGpu.vertexCount)
        }

        // 1. Render ambient NPC traffic vehicles on the corridor
        for (let i = 0; i < npcPoses.length; i += 1) {
          const npc = npcPoses[i]!
          if (!npc.visible) continue
          drawSingleVehicle(
            gl2,
            options,
            npc,
            zoom,
            nowMs,
            npc.isMoving && npc.speedKmh > 0.4 ? npcWheelAngleRad : 0,
          )
        }

        // 2. Render Hero vehicle prominently on top
        if (heroPose && heroPose.visible) {
          drawSingleVehicle(gl2, options, heroPose, zoom, nowMs, heroWheelAngleRad)
        }

        if (vao) {
          gl2.bindVertexArray(null)
        }
        gl2.bindBuffer(gl2.ARRAY_BUFFER, null)
      },

      onRemove(_mapInstance, gl) {
        const gl2 = gl as WebGL2RenderingContext
        for (const m of gpuMeshes.values()) {
          gl2.deleteBuffer(m.buffer)
        }
        gpuMeshes.clear()
        if (flyoverGpu) {
          gl2.deleteBuffer(flyoverGpu.buffer)
          flyoverGpu = null
        }
        if (vao) {
          gl2.deleteVertexArray(vao)
          vao = null
        }
        if (program) {
          gl2.deleteProgram(program)
          program = null
        }
      },
    }

    const syncOrder = () => {
      ensureVehicleLayerAboveLanes(map)
    }

    try {
      if (map.getLayer(VEHICLE_3D_LAYER_ID)) {
        map.removeLayer(VEHICLE_3D_LAYER_ID)
      }
      map.addLayer(customLayer)
      ensureVehicleLayerAboveLanes(map)
      map.triggerRepaint()
    } catch {
      // Ignore transient style teardown errors
    }

    map.on('styledata', syncOrder)
    map.on('idle', syncOrder)

    return () => {
      map.off('styledata', syncOrder)
      map.off('idle', syncOrder)
      try {
        if (map.getStyle() && map.getLayer(VEHICLE_3D_LAYER_ID)) {
          map.removeLayer(VEHICLE_3D_LAYER_ID)
        }
      } catch {
        // Map already destroyed
      }
    }
  }, [activeRoute, isStyleReady, mapRef, npcPosesRef, poseRef, styleRevision])

  return null
}
