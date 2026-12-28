// Builds public/<model>.bin from the untouched meshes in models/source.
// Run with `npm run sculpt`. Every edit is a smooth, local deformation, so the output stays
// reproducible and the measured landmarks in src/protocol.ts keep their meaning.
import { readFile, writeFile } from 'node:fs/promises'
import * as three from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { parse_body, mesh_magic, position_scale, detail_scale } from '../src/mesh.ts'

type vec = [number, number, number]
type body = {
  pos: number[]
  mat: number[]
  u: number[]
  v: number[]
  w: number[]
  tint: number[]
  tri: number[]
}
type filter = (b: body, i: number) => boolean

const skin = 0
const hair = 3
const short_hair = 5

const root = new URL('../', import.meta.url)

async function load(model: string): Promise<body> {
  const bytes = await readFile(new URL('models/source/' + model + '.bin', root))
  const data = parse_body(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  const count = data.positions.length / 3
  const b: body = { pos: [...data.positions], mat: [], u: [], v: [], w: [], tint: [], tri: [...data.indices] }
  for (let i = 0; i < count; i++) {
    b.mat.push(data.details[i * 4])
    b.u.push(data.details[i * 4 + 1])
    b.v.push(data.details[i * 4 + 2])
    b.w.push(data.details[i * 4 + 3])
    b.tint.push(0)
  }
  return b
}

const count = (b: body) => b.mat.length
const get = (b: body, i: number): vec => [b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2]]
const set = (b: body, i: number, p: vec) => {
  b.pos[i * 3] = p[0]
  b.pos[i * 3 + 1] = p[1]
  b.pos[i * 3 + 2] = p[2]
}
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t

function normals(b: body) {
  const n = new Float64Array(count(b) * 3)
  for (let k = 0; k < b.tri.length; k += 3) {
    const [i, j, l] = [b.tri[k], b.tri[k + 1], b.tri[k + 2]]
    const a = get(b, i)
    const e1 = get(b, j).map((x, d) => x - a[d])
    const e2 = get(b, l).map((x, d) => x - a[d])
    const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
    for (const v of [i, j, l]) for (let d = 0; d < 3; d++) n[v * 3 + d] += c[d]
  }
  for (let i = 0; i < count(b); i++) {
    const len = Math.hypot(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]) || 1
    for (let d = 0; d < 3; d++) n[i * 3 + d] /= len
  }
  return n
}

// Weight of a vertex inside an ellipsoid: 1 at the centre, easing to 0 at the surface.
function weight(p: vec, center: vec, radii: vec) {
  const d = Math.hypot((p[0] - center[0]) / radii[0], (p[1] - center[1]) / radii[1], (p[2] - center[2]) / radii[2])
  return d >= 1 ? 0 : (1 - d * d) ** 3
}

const any: filter = () => true
const torso: filter = (b, i) => b.w[i] < 0.3 && b.mat[i] === skin

// Displaces vertices by a fixed vector.
function move(b: body, center: vec, radii: vec, delta: vec, only = any) {
  for (let i = 0; i < count(b); i++) {
    if (!only(b, i)) continue
    const p = get(b, i)
    const k = weight(p, center, radii)
    if (k > 0) set(b, i, [p[0] + delta[0] * k, p[1] + delta[1] * k, p[2] + delta[2] * k])
  }
}

// Inflates (positive) or deflates (negative) the surface along its normals.
function swell(b: body, center: vec, radii: vec, amount: number, only = any) {
  const n = normals(b)
  for (let i = 0; i < count(b); i++) {
    if (!only(b, i)) continue
    const p = get(b, i)
    const k = weight(p, center, radii) * amount
    if (k) set(b, i, [p[0] + n[i * 3] * k, p[1] + n[i * 3 + 1] * k, p[2] + n[i * 3 + 2] * k])
  }
}

// Scales the region about its centre, per axis.
function stretch(b: body, center: vec, radii: vec, factor: vec, only = any) {
  for (let i = 0; i < count(b); i++) {
    if (!only(b, i)) continue
    const p = get(b, i)
    const k = weight(p, center, radii)
    if (k > 0) set(b, i, p.map((x, d) => center[d] + (x - center[d]) * (1 + (factor[d] - 1) * k)) as vec)
  }
}

// Taubin smoothing (shrink, then inflate) inside a weighted region: removes small steps in the surface
// without deflating it.
function relax(b: body, strength: (p: vec, i: number) => number, passes: number) {
  const ring: Set<number>[] = Array.from({ length: count(b) }, () => new Set())
  for (let k = 0; k < b.tri.length; k += 3) {
    for (let s = 0; s < 3; s++) {
      ring[b.tri[k + s]].add(b.tri[k + ((s + 1) % 3)])
      ring[b.tri[k + s]].add(b.tri[k + ((s + 2) % 3)])
    }
  }
  const k = [...Array(count(b)).keys()].map((i) => strength(get(b, i), i))
  for (let pass = 0; pass < passes * 2; pass++) {
    const factor = pass % 2 ? -0.53 : 0.5
    const next = [...b.pos]
    for (let i = 0; i < count(b); i++) {
      if (!k[i]) continue
      const p = get(b, i)
      const avg: vec = [0, 0, 0]
      for (const j of ring[i]) for (let d = 0; d < 3; d++) avg[d] += b.pos[j * 3 + d] / ring[i].size
      for (let d = 0; d < 3; d++) next[i * 3 + d] = p[d] + (avg[d] - p[d]) * factor * k[i]
    }
    b.pos = next
  }
}

// Mirrors an edit to both sides of the body.
// Closes the T-junction cracks where separately modelled parts meet (his head and body join at the base
// of the neck): every open skin edge with open vertices lying along it is split at them, so both sides
// share vertices. Without it the seam showed as a jagged line with mismatched normals.
function stitch(b: body) {
  let total = 0
  for (let round = 0; round < 4; round++) {
    const uses = new Map<string, number[]>()
    for (let k = 0; k < b.tri.length; k += 3) {
      for (let s = 0; s < 3; s++) {
        const a = b.tri[k + s]
        const c = b.tri[k + ((s + 1) % 3)]
        const key = a < c ? a + '/' + c : c + '/' + a
        const list = uses.get(key)
        if (list) list.push(k)
        else uses.set(key, [k])
      }
    }
    const open: [number, number, number][] = []
    const rim = new Set<number>()
    for (const [key, list] of uses) {
      if (list.length !== 1) continue
      const [a, c] = key.split('/').map(Number)
      if (b.mat[a] !== skin || b.mat[c] !== skin) continue
      open.push([a, c, list[0]])
      rim.add(a)
      rim.add(c)
    }
    const drop = new Set<number>()
    const add: number[] = []
    for (const [a, c, k] of open) {
      if (drop.has(k)) continue
      // Walk the edge in the triangle's own winding.
      const s = [0, 1, 2].find((s) => b.tri[k + s] !== a && b.tri[k + s] !== c)!
      const third = b.tri[k + s]
      const from = b.tri[k + ((s + 1) % 3)]
      const to = b.tri[k + ((s + 2) % 3)]
      const pa = get(b, from)
      const ab = get(b, to).map((x, d) => x - pa[d])
      const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2
      const inner: [number, number][] = []
      for (const v of rim) {
        if (v === from || v === to) continue
        const ap = get(b, v).map((x, d) => x - pa[d])
        const t = (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2
        if (t <= 0.01 || t >= 0.99) continue
        const off = Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t)
        if (off < 0.03 + 0.08 * Math.sqrt(len2)) inner.push([t, v])
      }
      if (!inner.length) continue
      inner.sort((p, q) => p[0] - q[0])
      const chain = [from, ...inner.map(([, v]) => v), to]
      for (let j = 0; j + 1 < chain.length; j++) add.push(third, chain[j], chain[j + 1])
      drop.add(k)
    }
    if (!drop.size) break
    total += drop.size
    const kept: number[] = []
    for (let k = 0; k < b.tri.length; k += 3) if (!drop.has(k)) kept.push(b.tri[k], b.tri[k + 1], b.tri[k + 2])
    b.tri = [...kept, ...add]
  }
  return total
}

// Raises (positive) or sinks (negative) the surface along its normals in a tube round a 3D polyline: a
// bone or tendon under the skin, or the groove between two muscles.
function tube(b: body, path: vec[], radius: number, amount: number, only = any) {
  const n = normals(b)
  for (let i = 0; i < count(b); i++) {
    if (!only(b, i)) continue
    const p = get(b, i)
    let best = Infinity
    for (let k = 0; k + 1 < path.length; k++) {
      const a = path[k]
      const ab = path[k + 1].map((x, d) => x - a[d])
      const ap = p.map((x, d) => x - a[d])
      const t = clamp((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2), 0, 1)
      best = Math.min(best, Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t))
    }
    if (best >= radius) continue
    const k = (1 - (best / radius) ** 2) ** 3 * amount
    set(b, i, [p[0] + n[i * 3] * k, p[1] + n[i * 3 + 1] * k, p[2] + n[i * 3 + 2] * k])
  }
}

function both(edit: (sign: number) => void) {
  edit(1)
  edit(-1)
}

function drop_material(b: body, material: number) {
  const keep = b.mat.map((m) => m !== material)
  const remap = new Int32Array(count(b)).fill(-1)
  const next: body = { pos: [], mat: [], u: [], v: [], w: [], tint: [], tri: [] }
  for (let i = 0; i < count(b); i++) {
    if (!keep[i]) continue
    remap[i] = next.mat.length
    next.pos.push(...get(b, i))
    next.mat.push(b.mat[i])
    next.u.push(b.u[i])
    next.v.push(b.v[i])
    next.w.push(b.w[i])
    next.tint.push(b.tint[i])
  }
  for (let k = 0; k < b.tri.length; k += 3) {
    const t = [remap[b.tri[k]], remap[b.tri[k + 1]], remap[b.tri[k + 2]]]
    if (t.every((x) => x >= 0)) next.tri.push(...t)
  }
  Object.assign(b, next)
}

// Piecewise linear lookup in a sorted [x, y] table.
function table(rows: [number, number][], x: number) {
  if (x <= rows[0][0]) return rows[0][1]
  for (let k = 1; k < rows.length; k++) {
    if (x <= rows[k][0]) {
      const [x0, y0] = rows[k - 1]
      const [x1, y1] = rows[k]
      return mix(y0, y1, smoothstep(0, 1, (x - x0) / (x1 - x0)))
    }
  }
  return rows[rows.length - 1][1]
}

type hair_spec = {
  centre_z: number
  // Hairline height for each azimuth around the head (0 = front, pi = nape).
  hairline: [number, number][]
  // Ellipsoid around the ear: the hair keeps clear of it.
  ear: { centre: vec; gap: vec; zone: vec }
  levels: number
  floor: number
  // Thickness and lock coordinate for a scalp point above the hairline.
  grow: (p: vec, edge: number, theta: number) => { t: number; lock: number }
  // Optional height the crown must reach.
  top?: number
}

// Hair grown from the scalp: the scalp triangles around the hairline are copied, subdivided and lifted
// along their normals. The patch reaches past the hairline; there the shell sinks under the skin, so the
// visible edge is the smooth curve where it crosses the scalp, not the triangle staircase.
function grow_hair(b: body, spec: hair_spec) {
  const n = normals(b)
  const { centre, gap, zone } = spec.ear
  const hairline = (x: number, y: number, z: number) => {
    const theta = Math.abs(Math.atan2(x, z - spec.centre_z))
    const line = table(spec.hairline, theta)
    const near_ear = 1 - Math.hypot((Math.abs(x) - centre[0]) / gap[0], (y - centre[1]) / gap[1], (z - centre[2]) / gap[2])
    return Math.min(y - line, -near_ear * 3)
  }
  const ear_zone = (p: vec) =>
    Math.hypot((Math.abs(p[0]) - centre[0]) / zone[0], (p[1] - centre[1]) / zone[1], (p[2] - centre[2]) / zone[2]) < 1
  const inside = (i: number) => {
    const p = get(b, i)
    return b.mat[i] === skin && p[1] > spec.floor && hairline(...p) > -2.4 && !ear_zone(p)
  }
  const patch: number[] = []
  for (let k = 0; k < b.tri.length; k += 3) {
    if (inside(b.tri[k]) && inside(b.tri[k + 1]) && inside(b.tri[k + 2])) patch.push(b.tri[k], b.tri[k + 1], b.tri[k + 2])
  }
  const local = new Map<number, number>()
  const pts: vec[] = []
  const nrm: vec[] = []
  const vert = (i: number) => {
    if (!local.has(i)) {
      local.set(i, pts.length)
      pts.push(get(b, i))
      nrm.push([n[i * 3], n[i * 3 + 1], n[i * 3 + 2]])
    }
    return local.get(i)!
  }
  let faces: number[] = patch.map(vert)
  // Phong tessellation midpoints keep the subdivided cap round instead of faceted.
  const project = (p: vec, at: vec, normal: vec) => {
    const d = (p[0] - at[0]) * normal[0] + (p[1] - at[1]) * normal[1] + (p[2] - at[2]) * normal[2]
    return p.map((x, k) => x - d * normal[k]) as vec
  }
  for (let level = 0; level < spec.levels; level++) {
    const mids = new Map<string, number>()
    const mid = (a: number, c: number) => {
      const key = a < c ? a + '/' + c : c + '/' + a
      if (!mids.has(key)) {
        mids.set(key, pts.length)
        const flat = pts[a].map((x, d) => (x + pts[c][d]) / 2) as vec
        const pa = project(flat, pts[a], nrm[a])
        const pc = project(flat, pts[c], nrm[c])
        pts.push(pa.map((x, d) => (x + pc[d]) / 2) as vec)
        const m = nrm[a].map((x, d) => x + nrm[c][d])
        const len = Math.hypot(...m) || 1
        nrm.push(m.map((x) => x / len) as vec)
      }
      return mids.get(key)!
    }
    const finer: number[] = []
    for (let k = 0; k < faces.length; k += 3) {
      const [a, c, e] = [faces[k], faces[k + 1], faces[k + 2]]
      const [ac, ce, ea] = [mid(a, c), mid(c, e), mid(e, a)]
      finer.push(a, ac, ea, ac, c, ce, ea, ce, e, ac, ce, ea)
    }
    faces = finer
  }
  // The shell always floats a little above the scalp where it shows, so the two never fight for the
  // same depth (that drew a sawtooth along the scalp triangles); past the hairline it sinks away.
  const float = 0.07
  const shape = (p: vec) => {
    const edge = hairline(...p)
    if (edge <= 0) return { t: float - 0.6 * smoothstep(0, 0.9, -edge), lock: 0, edge }
    const theta = Math.atan2(p[0], p[2] - spec.centre_z)
    const { t, lock } = spec.grow(p, edge, theta)
    // Clipped edges: thin at the hairline.
    return { t: float + Math.max(0, t) * smoothstep(0, 1.6, edge), lock, edge }
  }
  let lift = 1
  if (spec.top) {
    const scalp_top = Math.max(...pts.map((p) => p[1]))
    for (let pass = 0; pass < 4; pass++) {
      const peak = Math.max(...pts.map((p, i) => p[1] + nrm[i][1] * (float + Math.max(0, shape(p).t - float) * lift)))
      lift *= (spec.top - scalp_top - float) / (peak - scalp_top - float)
    }
  }
  // Only keep what can be seen: faces buried well under the scalp are dropped.
  const shapes = pts.map(shape)
  const kept: number[] = []
  for (let k = 0; k < faces.length; k += 3) {
    const f = [faces[k], faces[k + 1], faces[k + 2]]
    if (f.some((i) => shapes[i].edge > -0.3)) kept.push(...f)
  }
  const index = new Map<number, number>()
  for (const i of kept) {
    if (index.has(i)) continue
    index.set(i, count(b))
    const { t, lock, edge } = shapes[i]
    const q = pts[i].map((x, d) => x + nrm[i][d] * (t > float ? float + (t - float) * lift : t))
    b.pos.push(...q)
    b.mat.push(short_hair)
    b.u.push(lock)
    b.v.push(clamp(edge / 3, 0, 1))
    b.w.push(0)
    b.tint.push(0)
  }
  for (const i of kept) b.tri.push(index.get(i)!)
}

// A short, side-parted cut for him, replacing the swept-back cap.
function short_cut(b: body) {
  drop_material(b, hair)
  const part = (z: number) => 3.1 - 0.06 * (z - 8)
  let crown = 0
  for (let i = 0; i < count(b); i++) if (b.mat[i] === skin) crown = Math.max(crown, b.pos[i * 3 + 1])
  // Locks radiate from a whorl at the back end of the part, with a slight spiral. The across-lock
  // coordinate is the angle around that whorl, scaled to a whole number of locks, so the one seam
  // in the field lies exactly along the part, where real hair separates too.
  const whorl = new three.Vector3(2.6, 177.2, 0.4)
  const centre = new three.Vector3(0, 166, 3.9)
  const axis = whorl.clone().sub(centre).normalize()
  const forward = new three.Vector3(3.1, 174.2, 11).sub(whorl)
  const e1 = forward.sub(axis.clone().multiplyScalar(forward.dot(axis))).normalize().negate()
  const e2 = axis.clone().cross(e1)
  const locks = 36
  const flow = (p: vec) => {
    const v = new three.Vector3(...p).sub(centre)
    const along = v.dot(axis)
    const flat = v.clone().sub(axis.clone().multiplyScalar(along))
    const phi = Math.atan2(flat.dot(e2), flat.dot(e1))
    const spread = new three.Vector3(...p).distanceTo(whorl)
    return (phi / (2 * Math.PI)) * locks + 0.12 * spread
  }
  grow_hair(b, {
    centre_z: 3.9,
    hairline: [
      [0, 173.6],
      [0.45, 173.35],
      [0.78, 172.4],
      [1.1, 171.6],
      [1.32, 170.0],
      [1.44, 164.6],
      [1.56, 164.0],
      [1.72, 164.2],
      [1.95, 162.6],
      [2.3, 160.7],
      [2.7, 159.7],
      [Math.PI, 159.4],
    ],
    // The cut goes round the ear about a centimetre clear of it, and on down behind it to the nape.
    ear: { centre: [7.55, 164.6, 2.6], gap: [2.05, 3.95, 2.45], zone: [1.55, 3.7, 2.1] },
    levels: 2,
    floor: 155,
    top: 178.2,
    grow: ([x, y, z], edge, theta) => {
      const side = Math.abs(Math.sin(theta))
      const back = Math.max(0, -Math.cos(theta))
      const front = Math.max(0, Math.cos(theta))
      let t = 0.3 + 0.95 * smoothstep(170.5, crown - 0.5, y) * (1 - 0.45 * side)
      t += 0.18 * back * smoothstep(161, 168, y) * (1 - smoothstep(172, 176, y))
      // Clipped nape and sides: tight low down, fuller towards the crown.
      t *= mix(0.45, 1, smoothstep(159.5, 165, y))
      t += 0.42 * front ** 4 * smoothstep(172.5, 175, y) * (1 - smoothstep(176, crown, y))
      t -= 0.16 * side * (1 - smoothstep(165, 170, y))
      // Side part on the person's left, fading out at the crown.
      const groove = Math.exp(-(((x - part(z)) / 0.3) ** 2)) * smoothstep(171, 174, y) * smoothstep(-1, 5, z)
      t -= 0.45 * groove
      // Combed locks: shallow ridges that sweep away from the part and backwards.
      const lock = flow([x, y, z])
      const ridges = 0.09 * Math.sin(lock * 2 * Math.PI) + 0.04 * Math.sin(lock * 4 * Math.PI + x)
      t += ridges * smoothstep(0.4, 1.4, t) * smoothstep(0.6, 2.4, edge)
      return { t, lock }
    },
  })
}

// A thin layer of hair over her scalp, under the swept-back cap, so gaps in the cap show hair, not skin.
function under_hair(b: body) {
  grow_hair(b, {
    centre_z: 3.2,
    hairline: [
      [0, 161.4],
      [0.5, 161.0],
      [0.85, 159.9],
      [1.2, 158.6],
      [1.42, 154.6],
      [1.6, 153.9],
      [1.7, 156.2],
      [2.0, 156.4],
      [2.4, 151.8],
      [2.8, 148.4],
      [Math.PI, 147.6],
    ],
    ear: { centre: [7.05, 152.3, 1.7], gap: [2.2, 4.2, 2.7], zone: [1.45, 3.4, 2.0] },
    levels: 1,
    floor: 143,
    grow: ([x, y], _edge, theta) => ({
      t: 0.16 + 0.1 * smoothstep(156, 162, y),
      lock: (theta / (2 * Math.PI)) * 44 + 0.15 * Math.sin(y * 0.8 + x),
    }),
  })
}

// Stubble density for the lower face, stored in the tint channel.
function beard(b: body) {
  const cz = 3.9
  for (let i = 0; i < count(b); i++) {
    if (b.mat[i] !== skin) continue
    const [x, y, z] = get(b, i)
    if (y < 148 || y > 166) continue
    const ax = Math.abs(x)
    const theta = Math.abs(Math.atan2(x, z - cz))
    const upper = table(
      [
        [0, 161.45],
        [1.5, 161.3],
        [2.5, 160.55],
        [3.4, 160.25],
        [4.5, 161.2],
        [5.6, 162.6],
        [6.7, 163.9],
      ],
      ax,
    )
    const lower = table(
      [
        [0, 151.6],
        [0.6, 152.3],
        [1.0, 154.2],
        [1.35, 157.2],
        [1.6, 160],
      ],
      theta,
    )
    const lips = Math.hypot(x / 2.25, (y - 159.25) / 0.72) < 1 && z > 12
    let k = smoothstep(-1.1, 0.7, upper - y) * smoothstep(-0.3, 1.1, y - lower) * (1 - smoothstep(1.4, 1.62, theta))
    if (lips) k *= 0.1
    b.tint[i] = k
  }
}

// Pulls the ragged front edge of the original hair cap into a smooth line and tucks it into the scalp.
function tidy_hairline(b: body) {
  const edges = new Map<string, number>()
  for (let k = 0; k < b.tri.length; k += 3) {
    for (let s = 0; s < 3; s++) {
      const a = b.tri[k + s]
      const c = b.tri[k + ((s + 1) % 3)]
      if (b.mat[a] !== hair || b.mat[c] !== hair) continue
      const key = a < c ? a + '/' + c : c + '/' + a
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  }
  const rim = new Set<number>()
  const links = new Map<number, number[]>()
  for (const [key, uses] of edges) {
    if (uses !== 1) continue
    const [a, c] = key.split('/').map(Number)
    rim.add(a)
    rim.add(c)
    links.set(a, [...(links.get(a) ?? []), c])
    links.set(c, [...(links.get(c) ?? []), a])
  }
  const front = [...rim].filter((i) => b.pos[i * 3 + 2] > 0)
  // Smooth the rim curve, then blend the smoothing into the vertices just behind it.
  for (let pass = 0; pass < 12; pass++) {
    const next = new Map<number, vec>()
    for (const i of front) {
      const near = links.get(i)!.filter((j) => rim.has(j))
      if (near.length !== 2) continue
      const p = get(b, i)
      const avg = near.map((j) => get(b, j)).reduce((s, q) => s.map((x, d) => x + q[d] / 2) as vec, [0, 0, 0] as vec)
      next.set(i, p.map((x, d) => mix(x, avg[d], 0.5)) as vec)
    }
    for (const [i, p] of next) set(b, i, p)
  }
  // Tuck the rim slightly towards the skull so it reads as hair growing out of the scalp.
  const scalp = [...Array(count(b)).keys()].filter((i) => b.mat[i] === skin && b.pos[i * 3 + 1] > 140)
  for (const i of front) {
    const p = get(b, i)
    let best = -1
    let gap = Infinity
    for (const j of scalp) {
      const q = get(b, j)
      const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2
      if (d < gap) {
        gap = d
        best = j
      }
    }
    const q = get(b, best)
    set(b, i, p.map((x, d) => mix(x, q[d], 0.7)) as vec)
  }
}

// His body, to go with the sculpted head: a lean, trained build with readable anatomy under bare skin.
// Volumes stay modest so the girths in src/protocol.ts still describe a man of average build.
function sculpt_man_body(b: body) {
  const bare: filter = (b, i) => b.mat[i] === skin
  const front: filter = (b, i) => torso(b, i) && b.pos[i * 3 + 2] > 0
  // Pectorals: a plate over the upper chest with a crisp lower border that rises towards the armpit,
  // a groove over the sternum and a soft fade under the collarbone.
  const n = normals(b)
  for (let i = 0; i < count(b); i++) {
    if (!front(b, i)) continue
    const [x, y, z] = get(b, i)
    const ax = Math.abs(x)
    if (ax > 17 || y < 118 || y > 147) continue
    const border = table(
      [
        [1.5, 124.2],
        [6, 124.4],
        [10, 125.1],
        [13, 127.4],
        [15.5, 131.6],
      ],
      ax,
    )
    const shelf = smoothstep(border - 0.2, border + 1.3, y)
    // Fades out towards the collarbone, the sternum, the armpit and round the side of the chest.
    const fade =
      (1 - smoothstep(137, 145.5, y)) *
      smoothstep(0.8, 3.2, ax) *
      (1 - smoothstep(13.5, 16.5, ax)) *
      smoothstep(2, 7, z)
    // A plate rather than a mound: even thickness, a little more at the outer lower edge.
    const bulk = 0.78 + 0.14 * smoothstep(7, 12, ax)
    let k = bulk * shelf * fade
    // The skin under the border tucks in a little.
    k -= 0.2 * (1 - smoothstep(0, 1.6, Math.abs(y - (border - 1)))) * fade
    if (Math.abs(k) < 1e-4) continue
    set(b, i, [x + n[i * 3] * k * 0.6, y + n[i * 3 + 1] * k * 0.6, z + Math.max(0.2, n[i * 3 + 2]) * k])
  }
  both((s) => {
    // Collarbones, with the hollow above them.
    const clavicle: vec[] = [
      [2 * s, 145.3, 7.2],
      [6 * s, 145.9, 7.0],
      [10 * s, 146.9, 5.6],
      [14 * s, 147.9, 3.2],
      [16.8 * s, 148.2, 1.0],
    ]
    tube(b, clavicle, 1.15, 0.32, front)
    tube(b, clavicle.map(([x, y, z]) => [x, y + 1.9, z - 0.9] as vec), 1.2, -0.3, front)
    // Trapezius: the slope from the neck to the shoulder.
    move(b, [9 * s, 148.6, -2.2], [6, 3.2, 5.5], [0.25 * s, 0.75, -0.15], bare)
    // Deltoids: a rounder, broader shoulder cap, front and rear heads.
    swell(b, [19.6 * s, 143.2, 0.2], [4.6, 6.4, 5.4], 0.75, bare)
    swell(b, [17.6 * s, 142.2, 4.6], [3.4, 5.2, 3.2], 0.35, bare)
    swell(b, [18.2 * s, 142.2, -4.6], [3.6, 5.2, 3.2], 0.32, bare)
    // Biceps in front, triceps behind, and the forearm extensors below the elbow.
    swell(b, [21.9 * s, 133.2, 3.6], [3.3, 6.8, 2.9], 0.5, bare)
    swell(b, [22.4 * s, 135.2, -4.8], [3.4, 7.2, 2.8], 0.36, bare)
    swell(b, [24.6 * s, 109.4, 2.4], [2.6, 5.8, 2.6], 0.32, bare)
    // Sternocleidomastoid: from behind the ear to the top of the sternum.
    tube(
      b,
      [
        [6.2 * s, 160.4, 0.4],
        [4.6 * s, 154.6, 3.6],
        [2.6 * s, 149.4, 6.0],
        [1.4 * s, 146.6, 6.9],
      ],
      1.15,
      0.28,
      bare,
    )
    // Shoulder blades and the long back muscles either side of the spine.
    swell(b, [9.4 * s, 137.4, -9.4], [4.4, 6.4, 2.4], 0.22, torso)
    tube(
      b,
      [
        [3 * s, 140, -8.6],
        [3.2 * s, 124, -9.6],
        [3.6 * s, 108, -9.2],
      ],
      2.3,
      0.18,
      torso,
    )
  })
  // Grooves down the spine and the midline of the belly.
  tube(b, [[0, 146, -7.8], [0, 126, -9.9], [0, 104, -9.6]], 1.3, -0.24, torso)
  tube(b, [[0, 123, 12.4], [0, 112, 12.3], [0, 104, 12.0]], 1.0, -0.16, front)
  // Faint tendinous lines across the rectus abdominis, and its outer edges.
  for (const y of [119.2, 113.6])
    tube(b, [[-5.2, y + 0.5, 11], [-1.2, y, 12.4], [1.2, y, 12.4], [5.2, y + 0.5, 11]], 0.9, -0.1, front)
  both((s) =>
    tube(b, [[6.4 * s, 123, 11], [6.9 * s, 114, 11.2], [6.2 * s, 104, 11]], 1.3, -0.12, front),
  )
}

function sculpt_man(b: body) {
  sculpt_man_body(b)
  const head: filter = (b, i) => b.mat[i] !== hair
  // Square, wider mandible with a defined angle.
  both((s) => move(b, [5.7 * s, 156.4, 2.4], [3.1, 3.2, 4.4], [0.8 * s, -0.35, -0.1], head))
  // Recess the neck just under the jaw so the mandible casts a clear edge.
  both((s) => swell(b, [4.9 * s, 152.6, 3.6], [2.3, 2.0, 3.0], -0.38, head))
  both((s) => move(b, [4.4 * s, 155.2, 6.4], [2.6, 2.2, 3.2], [0.35 * s, -0.18, 0.1], head))
  // Clean jaw line: lift and tuck the soft tissue under the mandible.
  both((s) => move(b, [3.6 * s, 153.4, 6.8], [3.4, 2.1, 3.8], [0, 0.32, -0.85], head))
  move(b, [0, 152.6, 9.6], [3.0, 1.7, 3.1], [0, 0.2, -0.75], head)
  // Stronger, broader chin.
  move(b, [0, 156.0, 13.2], [2.8, 2.0, 2.6], [0, -0.3, 0.38], head)
  stretch(b, [0, 156.3, 13.0], [3.1, 2.2, 2.8], [1.2, 1, 1], head)
  // Brow ridge and glabella.
  both((s) => swell(b, [3.3 * s, 168.7, 12.4], [2.9, 1.25, 1.9], 0.3, head))
  swell(b, [0, 168.4, 13.7], [1.5, 1.1, 1.3], 0.16, head)
  // Larger nose: tip forward, alae wider, bridge a little higher.
  swell(b, [0, 162.6, 15.5], [1.35, 1.25, 1.2], 0.2, head)
  both((s) => move(b, [1.55 * s, 161.9, 14.0], [1.1, 0.9, 1.1], [0.17 * s, 0, 0.02], head))
  swell(b, [0, 165.6, 13.9], [0.8, 1.8, 1.0], 0.1, head)
  // Leaner cheeks with visible cheekbones.
  both((s) => swell(b, [4.7 * s, 160.6, 9.3], [1.9, 1.9, 2.2], -0.38, head))
  both((s) => swell(b, [5.05 * s, 164.6, 9.5], [1.9, 1.15, 1.9], 0.2, head))
  // Thinner lips.
  stretch(b, [0, 159.3, 14.4], [2.7, 1.25, 1.6], [1.02, 0.84, 1], head)
  // Slightly more open eyes: lift the upper lid margin and its lashes, not the eyeball.
  const lid: filter = (b, i) => b.mat[i] === skin || b.mat[i] === 2
  both((s) => move(b, [3.2 * s, 166.88, 12.6], [1.75, 0.46, 1.3], [0, 0.15, 0.03], lid))
  // The jaw and neck edits above leave ripples round the neck: smooth them out, keeping the chin, the
  // jaw line and the Adam's apple.
  relax(
    b,
    ([x, y, z], i) =>
      b.mat[i] === skin
        ? smoothstep(144.5, 147, y) *
          (1 - smoothstep(155.5, 157.5, y)) *
          (1 - smoothstep(9, 11.5, z) * smoothstep(152, 154, y)) *
          (1 - 0.8 * Math.exp(-((x / 1.3) ** 2) - ((y - 149.7) / 1.8) ** 2) * smoothstep(5, 6.5, z))
        : 0,
    30,
  )
  // Laryngeal prominence.
  swell(b, [0, 149.7, 6.6], [1.05, 1.6, 1.3], 0.42, head)
  beard(b)
  nails(b)
  // Smooth away the step left on the scalp by the old hair cap, so the new hairline sits on clean skin.
  relax(
    b,
    ([x, y, z], i) =>
      b.mat[i] === skin && Math.hypot((Math.abs(x) - 7.6) / 2, (y - 164.5) / 4.5, (z - 2.4) / 2.6) > 1.2
        ? smoothstep(169.4, 170.8, y)
        : 0,
    60,
  )
  short_cut(b)
}

// Round, fuller bust: along every ray from a centre behind the nipple the surface becomes the
// smooth union of the chest and a sphere, so the lower pole fills out and the base blends into the
// chest wall. The cups of the top follow because they are painted on the skin mesh.
const bust = { radius: 7.3, forward: 1.8, blend: 3.0 }
// Vertices the bust pushed out, smoothed afterwards.
const moved = new Set<number>()
function round_bust(b: body, sign: number) {
  let tip = -1
  for (let i = 0; i < count(b); i++) {
    const [x, y, z] = get(b, i)
    if (!torso(b, i) || x * sign < 3 || x * sign > 14 || y < 110 || y > 128) continue
    if (tip < 0 || z > b.pos[tip * 3 + 2]) tip = i
  }
  const apex = get(b, tip)
  // Each breast points a little outwards and down.
  const axis: vec = [0.2 * sign, -0.12, 1]
  const length = Math.hypot(...axis)
  const dir = axis.map((x) => x / length) as vec
  const { radius, forward, blend } = bust
  const centre = apex.map((x, d) => x + dir[d] * (forward - radius)) as vec
  const n = normals(b)
  for (let i = 0; i < count(b); i++) {
    if (!torso(b, i)) continue
    const p = get(b, i)
    const r = p.map((x, d) => x - centre[d])
    const d = Math.hypot(...r)
    if (d > radius * 1.06 + blend || d < 1e-6) continue
    const u = r.map((x) => x / d)
    const facing = u[0] * dir[0] + u[1] * dir[1] + u[2] * dir[2]
    // Stay off the armpit and the side of the chest.
    const w = smoothstep(-0.25, 0.25, facing) * (1 - smoothstep(0.45, 0.95, u[0] * sign))
    if (!w) continue
    // Teardrop rather than a ball: the upper pole slopes into the chest, the lower pole is full.
    const size = radius * (1 - 0.13 * smoothstep(0.25, 0.9, u[1]) + 0.04 * smoothstep(0.1, 0.7, -u[1]))
    // Smooth maximum of the chest and the shape along the ray, softer where it meets the upper chest.
    const soft = blend * (1 + 0.7 * smoothstep(0.15, 0.8, u[1]))
    const h = Math.max(soft - Math.abs(d - size), 0) / soft
    const union = Math.max(d, size) + (h * h * soft) / 4
    const shift = w * (union - d)
    if (shift > 0.02) moved.add(i)
    // Near the edge of the top keep only the push along the normal: sliding along the skin
    // would kink the printed binding of the armhole.
    const along = shift * (u[0] * n[i * 3] + u[1] * n[i * 3 + 1] + u[2] * n[i * 3 + 2])
    const slide = smoothstep(1.5, 3.5, Math.abs(b.u[i]))
    set(b, i, p.map((x, j) => x + n[i * 3 + j] * along + (u[j] * shift - n[i * 3 + j] * along) * slide) as vec)
  }
}

function sculpt_woman(b: body) {
  both((s) => round_bust(b, s))
  // Even out the faceting the reshaping leaves in the triangles it stretched.
  // Vertices near the edge of the top stay put: sliding them would bend its printed border.
  relax(b, (_, i) => (moved.has(i) ? 0.6 * smoothstep(1.8, 3, Math.abs(b.u[i])) : 0), 6)
  tidy_hairline(b)
  under_hair(b)
  nails(b)
}

// Toenails, stored as negative tint: the upper face of each toe tip. (Fingernails are left out: with
// the palms towards the thighs they are hardly ever in view.)
function nails(b: body) {
  const n = normals(b)
  const bin = (a: number, c: number, size: number) => Math.round(a / size) + '/' + Math.round(c / size)
  // Toes: the front-most surface of each toe, facing up.
  const reach = new Map<string, number>()
  for (let i = 0; i < count(b); i++) {
    const [x, y, z] = get(b, i)
    if (b.mat[i] !== skin || y > 4) continue
    const key = bin(x, 0, 0.35)
    reach.set(key, Math.max(reach.get(key) ?? -Infinity, z))
  }
  for (let i = 0; i < count(b); i++) {
    const [x, y, z] = get(b, i)
    if (b.mat[i] !== skin || y > 4) continue
    const tip = smoothstep(1.15, 0.55, reach.get(bin(x, 0, 0.35))! - z)
    const up = smoothstep(0.3, 0.6, n[i * 3 + 1] + 0.3 * n[i * 3 + 2])
    b.tint[i] = -tip * up * smoothstep(0.35, 0.8, y)
  }
}

// Ambient occlusion and a signed curvature, both per vertex.
function bake(b: body) {
  // Hidden parts of the hair shell sit inside the head; they must not occlude the skin.
  const visible: number[] = []
  const no_shell: number[] = []
  for (let k = 0; k < b.tri.length; k += 3) {
    const t = [b.tri[k], b.tri[k + 1], b.tri[k + 2]]
    if (!t.every((i) => b.mat[i] === short_hair && b.v[i] <= 0)) visible.push(...t)
    if (!t.some((i) => b.mat[i] === short_hair)) no_shell.push(...t)
  }
  const geometry = new three.BufferGeometry()
  geometry.setAttribute('position', new three.Float32BufferAttribute(b.pos, 3))
  geometry.setIndex(visible)
  const bvh = new MeshBVH(geometry)
  // The short hair shell lies a millimetre off the scalp, so it would black out the skin under it, and
  // the coarse skin triangles would carry that dark into sawteeth below the hairline. Skin ignores it.
  const bare_geometry = new three.BufferGeometry()
  bare_geometry.setAttribute('position', new three.Float32BufferAttribute(b.pos, 3))
  bare_geometry.setIndex(no_shell)
  const bare = new MeshBVH(bare_geometry)
  const n = normals(b)
  const ray = new three.Ray()
  const samples = 72
  const reach = 14
  const ao = new Float64Array(count(b))
  // A fixed spherical Fibonacci set keeps the bake deterministic.
  const dirs: vec[] = []
  for (let k = 0; k < samples; k++) {
    const y = 1 - (k + 0.5) / samples
    const r = Math.sqrt(1 - y * y)
    const a = k * Math.PI * (3 - Math.sqrt(5))
    dirs.push([Math.cos(a) * r, y, Math.sin(a) * r])
  }
  for (let i = 0; i < count(b); i++) {
    const p = get(b, i)
    const nv: vec = [n[i * 3], n[i * 3 + 1], n[i * 3 + 2]]
    // Build a basis around the normal and send cosine-weighted rays.
    const helper: vec = Math.abs(nv[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    const t1 = new three.Vector3(...helper).cross(new three.Vector3(...nv)).normalize()
    const t2 = new three.Vector3(...nv).cross(t1)
    let blocked = 0
    let total = 0
    for (const [dx, dy, dz] of dirs) {
      const dir = new three.Vector3()
        .addScaledVector(t1, dx)
        .addScaledVector(t2, dz)
        .addScaledVector(new three.Vector3(...nv), dy)
      const cos = dy
      ray.origin.set(p[0] + nv[0] * 0.04, p[1] + nv[1] * 0.04, p[2] + nv[2] * 0.04)
      ray.direction.copy(dir)
      const hit = (b.mat[i] === skin ? bare : bvh).raycastFirst(ray, three.DoubleSide, 0, reach)
      total += cos
      if (hit) blocked += cos * (1 - (hit.distance / reach) ** 2)
    }
    ao[i] = 1 - blocked / total
  }
  // Curvature: average of neighbour offsets projected on the normal, scaled by edge length.
  const curve = new Float64Array(count(b))
  const seen = new Float64Array(count(b))
  for (let k = 0; k < b.tri.length; k += 3) {
    for (let s = 0; s < 3; s++) {
      const i = b.tri[k + s]
      for (const j of [b.tri[k + ((s + 1) % 3)], b.tri[k + ((s + 2) % 3)]]) {
        const d = get(b, j).map((x, a) => x - b.pos[i * 3 + a])
        const len2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1
        curve[i] += (d[0] * n[i * 3] + d[1] * n[i * 3 + 1] + d[2] * n[i * 3 + 2]) / len2
        seen[i]++
      }
    }
  }
  for (let i = 0; i < count(b); i++) curve[i] /= seen[i] || 1
  // Relax the raw estimate over the one-ring: single-vertex spikes become soft, readable creases.
  const ring: number[][] = Array.from({ length: count(b) }, () => [])
  for (let k = 0; k < b.tri.length; k += 3) {
    for (let s = 0; s < 3; s++) ring[b.tri[k + s]].push(b.tri[k + ((s + 1) % 3)], b.tri[k + ((s + 2) % 3)])
  }
  for (let pass = 0; pass < 10; pass++) {
    const next = new Float64Array(count(b))
    for (let i = 0; i < count(b); i++) {
      let sum = curve[i]
      for (const j of ring[i]) sum += curve[j]
      next[i] = sum / (ring[i].length + 1)
    }
    curve.set(next)
  }
  // Normalise so the 2nd-98th percentile spans roughly [-1, 1].
  const sorted = [...curve].sort((a, b) => a - b)
  const spread = Math.max(-sorted[Math.floor(sorted.length * 0.02)], sorted[Math.floor(sorted.length * 0.98)])
  for (let i = 0; i < count(b); i++) curve[i] = clamp(curve[i] / spread, -1, 1)
  // At its rim the hair shell takes the shading and the stubble of the scalp under it, so the fade ends without a line.
  // (The shell is much finer than the scalp, whose coarse triangles spread the shadow of the ear.)
  const at = { point: new three.Vector3(), distance: 0, faceIndex: 0 }
  const corners = [new three.Vector3(), new three.Vector3(), new three.Vector3()] as const
  const weights = new three.Vector3()
  for (let i = 0; i < count(b); i++) {
    if (b.mat[i] !== short_hair) continue
    bare.closestPointToPoint(new three.Vector3(...get(b, i)), at)
    // The index of the tree is reordered as it is built: read the triangle from the geometry.
    const face = [0, 1, 2].map((k) => bare_geometry.index!.getX(at.faceIndex * 3 + k))
    if (face.some((j) => b.mat[j] !== skin)) continue
    face.forEach((j, k) => corners[k].set(...get(b, j)))
    three.Triangle.getBarycoord(at.point, ...corners, weights)
    const own = smoothstep(0.2, 1.4, b.v[i])
    const under = (field: ArrayLike<number>) => face.reduce((sum, j, k) => sum + field[j] * weights.getComponent(k), 0)
    ao[i] = under(ao) + (ao[i] - under(ao)) * own
    curve[i] = under(curve) + (curve[i] - under(curve)) * own
    b.tint[i] = Math.max(0, under(b.tint)) * (1 - own)
  }
  return { ao, curve }
}

function encode(b: body, shade: { ao: Float64Array; curve: Float64Array }) {
  const stride = 10
  const n = count(b)
  if (n > 65535) throw new Error('Too many vertices for 16-bit indices: ' + n)
  const buffer = new ArrayBuffer(16 + n * stride * 2 + b.tri.length * 2)
  new Uint32Array(buffer, 0, 4).set([mesh_magic, n, b.tri.length / 3, stride])
  const data = new Int16Array(buffer, 16, n * stride)
  for (let i = 0; i < n; i++) {
    const row = [
      b.pos[i * 3] * position_scale,
      b.pos[i * 3 + 1] * position_scale,
      b.pos[i * 3 + 2] * position_scale,
      b.mat[i],
      b.u[i] * detail_scale,
      b.v[i] * detail_scale,
      b.w[i] * detail_scale,
      shade.ao[i] * detail_scale,
      shade.curve[i] * detail_scale,
      b.tint[i] * detail_scale,
    ]
    data.set(row.map((x) => clamp(Math.round(x), -32768, 32767)), i * stride)
  }
  new Uint16Array(buffer, 16 + n * stride * 2, b.tri.length).set(b.tri)
  return new Uint8Array(buffer)
}

const only = process.argv.slice(2)
for (const [model, sculpt] of [
  ['woman', sculpt_woman],
  ['man', sculpt_man],
] as const) {
  if (only.length && !only.includes(model)) continue
  const started = performance.now()
  const b = await load(model)
  const stitched = stitch(b)
  sculpt(b)
  const shade = bake(b)
  await writeFile(new URL('public/' + model + '.bin', root), encode(b, shade))
  const seconds = ((performance.now() - started) / 1000).toFixed(1)
  console.log(model, count(b), 'vertices', b.tri.length / 3, 'triangles', stitched, 'stitched', seconds + ' s')
}
