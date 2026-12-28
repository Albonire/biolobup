// Builds public/<model>.bin from the untouched meshes in models/source.
// Run with `npm run sculpt`. Every edit is a smooth, local deformation, so the output stays
// reproducible and the measured landmarks in src/protocol.ts keep their meaning.
import { readFile, writeFile } from 'node:fs/promises'
import * as three from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { parse_body, section, circumference, mesh_magic, position_scale, detail_scale } from '../src/mesh.ts'
import { geometry as landmark, models, type model_id } from '../src/protocol.ts'
import { refine } from '../src/refine.ts'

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
// Whether an edit reaches a vertex, or how much of it does (0 to 1).
type filter = (b: body, i: number) => boolean | number

const skin = 0
const hair = 3
const bun = 4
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
    const share = Number(only(b, i))
    if (!share) continue
    const p = get(b, i)
    const k = weight(p, center, radii) * share
    if (k > 0) set(b, i, [p[0] + delta[0] * k, p[1] + delta[1] * k, p[2] + delta[2] * k])
  }
}

// Inflates (positive) or deflates (negative) the surface along its normals.
function swell(b: body, center: vec, radii: vec, amount: number, only = any) {
  const n = normals(b)
  for (let i = 0; i < count(b); i++) {
    const share = Number(only(b, i))
    if (!share) continue
    const p = get(b, i)
    const k = weight(p, center, radii) * amount * share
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
    const share = Number(only(b, i))
    if (!share) continue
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
    const k = (1 - (best / radius) ** 2) ** 3 * amount * share
    set(b, i, [p[0] + n[i * 3] * k, p[1] + n[i * 3 + 1] * k, p[2] + n[i * 3 + 2] * k])
  }
}

function both(edit: (sign: number) => void) {
  edit(1)
  edit(-1)
}

// The source trunk has edges of two or three centimetres, too coarse to carry a muscle or a breast:
// anything finer than its triangles came out as lumps. This splits the long edges first, so every
// volume below is modelled on several vertices.
function densify(b: body, limit: (x: number, y: number, z: number, arm: number) => number) {
  const n = count(b)
  const details = new Float32Array(n * 4)
  const shade = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) details.set([b.mat[i], b.u[i], b.v[i], b.w[i]], i * 4)
  const fine = refine({ positions: Float32Array.from(b.pos), details, shade, indices: Uint32Array.from(b.tri) }, 0, 3, limit)
  b.pos = [...fine.positions]
  b.tri = [...fine.indices]
  for (let i = n; i < b.pos.length / 3; i++) {
    b.mat.push(skin)
    b.u.push(fine.details[i * 4 + 1])
    b.v.push(fine.details[i * 4 + 2])
    b.w.push(fine.details[i * 4 + 3])
    b.tint.push(0)
  }
}

// Fairing: removes the bumps and dents narrower than `size` centimetres and keeps the broad shape. It
// minimises the change of curvature against the distance to the original surface (an implicit
// bi-Laplacian step with cotangent weights), so, unlike `relax`, it does not depend on how fine the
// triangles are, hardly shrinks a limb and hardly slides the printed clothes. `strength` is 0 to 1.
function fair(b: body, strength: (p: vec, i: number) => number, size: number) {
  const share = new Float64Array(count(b))
  for (let i = 0; i < count(b); i++) if (b.mat[i] === skin) share[i] = strength(get(b, i), i)
  // The vertices round those to be moved, with a short index each.
  const short = new Map<number, number>()
  const own = (i: number) => {
    let at = short.get(i)
    if (at === undefined) short.set(i, (at = short.size))
    return at
  }
  const from: number[] = []
  const to: number[] = []
  const pull: number[] = []
  const area: number[] = []
  for (let k = 0; k < b.tri.length; k += 3) {
    const t = [b.tri[k], b.tri[k + 1], b.tri[k + 2]]
    if (!t.some((i) => share[i])) continue
    const p = t.map((i) => get(b, i))
    for (let c = 0; c < 3; c++) {
      const u = p[(c + 1) % 3].map((x, d) => x - p[c][d])
      const v = p[(c + 2) % 3].map((x, d) => x - p[c][d])
      const double = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
      from.push(own(t[(c + 1) % 3]))
      to.push(own(t[(c + 2) % 3]))
      // Slivers would pull without limit.
      pull.push(clamp((u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / Math.max(double, 1e-6), 0.02, 4) / 2)
      const corner = own(t[c])
      area[corner] = (area[corner] ?? 0) + double / 6
    }
  }
  const ids = [...short.keys()]
  const n = ids.length
  const hold = ids.map((i, k) => (share[i] ? area[k] / share[i] : 0))
  const stiffness = (size / (2 * Math.PI)) ** 4
  const laplace = (x: Float64Array) => {
    const out = new Float64Array(n)
    for (let e = 0; e < from.length; e++) {
      const d = pull[e] * (x[from[e]] - x[to[e]])
      out[from[e]] += d
      out[to[e]] -= d
    }
    return out
  }
  const bilaplace = (x: Float64Array) => laplace(laplace(x).map((value, k) => value / area[k]))
  const dot = (a: Float64Array, c: Float64Array) => a.reduce((sum, x, k) => sum + x * c[k], 0)
  // Conjugate gradients on the offset from the original position, axis by axis.
  for (let axis = 0; axis < 3; axis++) {
    const rest = bilaplace(Float64Array.from(ids, (i) => b.pos[i * 3 + axis])).map((x, k) => (hold[k] ? -stiffness * x : 0))
    const offset = new Float64Array(n)
    const step = Float64Array.from(rest)
    let now = dot(rest, rest)
    const goal = now * 1e-8
    for (let round = 0; round < 400 && now > goal; round++) {
      const bent = bilaplace(step)
      const pushed = step.map((x, k) => (hold[k] ? hold[k] * x + stiffness * bent[k] : 0))
      const alpha = now / dot(step, pushed)
      for (let k = 0; k < n; k++) {
        offset[k] += alpha * step[k]
        rest[k] -= alpha * pushed[k]
      }
      const next = dot(rest, rest)
      for (let k = 0; k < n; k++) step[k] = rest[k] + (next / now) * step[k]
      now = next
    }
    for (let k = 0; k < n; k++) b.pos[ids[k] * 3 + axis] += offset[k]
  }
}

// Smooth lookup in a sorted [x, y] table: a cubic through the rows that never overshoots them.
function curve_at(rows: [number, number][], x: number) {
  const last = rows.length - 1
  if (x <= rows[0][0]) return rows[0][1]
  if (x >= rows[last][0]) return rows[last][1]
  let k = 0
  while (x > rows[k + 1][0]) k++
  const rise = (j: number) => (rows[j + 1][1] - rows[j][1]) / (rows[j + 1][0] - rows[j][0])
  const slope = (j: number) => {
    if (j === 0 || j === last) return 0
    const [a, c] = [rise(j - 1), rise(j)]
    return a * c <= 0 ? 0 : (2 * a * c) / (a + c)
  }
  const h = rows[k + 1][0] - rows[k][0]
  const t = (x - rows[k][0]) / h
  return (
    rows[k][1] * (1 + 2 * t) * (1 - t) ** 2 +
    slope(k) * h * t * (1 - t) ** 2 +
    rows[k + 1][1] * t * t * (3 - 2 * t) +
    slope(k + 1) * h * t * t * (t - 1)
  )
}

// Moves the skin along its normals by an amount that depends on the height and on the way it faces:
// outwards, forwards or backwards. It redraws the silhouette without leaving any local shape behind.
type profile = [number, number][]
const still: profile = [[0, 0], [1, 0]]
function contour(b: body, { side = still, front = still, back = still }: { side?: profile; front?: profile; back?: profile }) {
  const n = normals(b)
  for (let i = 0; i < count(b); i++) {
    if (b.mat[i] !== skin) continue
    const own = 1 - smoothstep(0.08, 0.6, b.w[i])
    if (!own) continue
    const [x, y, z] = get(b, i)
    const [nx, nz] = [n[i * 3], n[i * 3 + 2]]
    const outwards = Math.max(0, nx * Math.sign(x)) ** 2
    const k = own * (curve_at(side, y) * outwards + curve_at(nz > 0 ? front : back, y) * nz * nz)
    if (k) set(b, i, [x + nx * k, y + n[i * 3 + 1] * k, z + nz * k])
  }
}

// The same for the arms, all round.
function arm_contour(b: body, rows: profile) {
  const n = normals(b)
  for (let i = 0; i < count(b); i++) {
    if (b.mat[i] !== skin) continue
    const [x, y, z] = get(b, i)
    const k = smoothstep(0.1, 0.75, b.w[i]) * curve_at(rows, y)
    if (k) set(b, i, [x + n[i * 3] * k, y + n[i * 3 + 1] * k, z + n[i * 3 + 2] * k])
  }
}

// The chest wall as a smooth surface: a thin plate, in cylindrical coordinates round the rib cage,
// through the vertices that `anchor` accepts. Where it rejects them (under the breasts, or round his
// nipples) the plate spans the gap as the ribs would. `slack` lets it pass near the anchors, not through.
const ribs = { z: 2, radius: 12.5 }
const around = (x: number, z: number) => Math.atan2(x, z - ribs.z) * ribs.radius
function chest_wall(b: body, anchor: (s: number, y: number) => boolean, slack: number) {
  const spots = new Map<string, [number, number, number]>()
  for (let i = 0; i < count(b); i++) {
    const [x, y, z] = get(b, i)
    if (!torso(b, i) || z < -1) continue
    const s = around(x, z)
    if (!anchor(s, y)) continue
    const key = Math.round(s / 1.7) + '/' + Math.round(y / 1.7)
    if (!spots.has(key)) spots.set(key, [s, y, Math.hypot(x, z - ribs.z)])
  }
  const at = [...spots.values()]
  const n = at.length
  const bend = (d2: number) => (d2 < 1e-9 ? 0 : 0.5 * d2 * Math.log(d2))
  const size = n + 3
  const rows = at.map(([s, y, r], i) => [
    ...at.map(([s2, y2], j) => bend((s - s2) ** 2 + (y - y2) ** 2) + (i === j ? slack : 0)),
    1, s, y, r,
  ])
  for (let k = 0; k < 3; k++) rows.push([...at.map(([s, y]) => [1, s, y][k]), 0, 0, 0, 0])
  // Gaussian elimination with partial pivoting.
  for (let c = 0; c < size; c++) {
    let pivot = c
    for (let r = c + 1; r < size; r++) if (Math.abs(rows[r][c]) > Math.abs(rows[pivot][c])) pivot = r
    ;[rows[c], rows[pivot]] = [rows[pivot], rows[c]]
    for (let r = c + 1; r < size; r++) {
      const f = rows[r][c] / rows[c][c]
      if (f) for (let j = c; j <= size; j++) rows[r][j] -= f * rows[c][j]
    }
  }
  const x = new Float64Array(size)
  for (let r = size - 1; r >= 0; r--) {
    let sum = rows[r][size]
    for (let j = r + 1; j < size; j++) sum -= rows[r][j] * x[j]
    x[r] = sum / rows[r][r]
  }
  return (s: number, y: number) =>
    at.reduce((sum, [s2, y2], j) => sum + x[j] * bend((s - s2) ** 2 + (y - y2) ** 2), x[n] + x[n + 1] * s + x[n + 2] * y)
}

// Brings the girths under the tape to the values in src/protocol.ts, by scaling a band of the trunk or
// of the arms about its own axis. The reshaping above may then move them freely. `width` is how much of
// the change goes to the width of the trunk; the rest goes to its depth, so a waist drawn in stays so.
// The depth grows towards the hollow of the back, not at the belly.
function fit_girths(b: body, model: model_id, width = 1) {
  for (const [index, reach] of [[3, 11], [4, 12], [5, 9]] as const) {
    const { target, arm } = landmark(model, index)
    const wanted = models[model].values[index]
    for (let round = 0; round < 12; round++) {
      const details = new Float32Array(count(b) * 4)
      for (let i = 0; i < count(b); i++) details.set([b.mat[i], b.u[i], b.v[i], b.w[i]], i * 4)
      const mesh = { positions: Float32Array.from(b.pos), details, shade: new Float32Array(0), indices: Uint32Array.from(b.tri) }
      const loop = section(mesh, target, arm)
      const error = wanted / circumference(loop) - 1
      if (Math.abs(error) < 1e-4) break
      const middle = [0, 1].map((k) => {
        const line = loop.map((p) => p[k])
        return mix(Math.min(...line), Math.max(...line), k && width < 1 && !arm ? 0.8 : 0.5)
      })
      for (let i = 0; i < count(b); i++) {
        if (b.mat[i] !== skin) continue
        const [x, y, z] = get(b, i)
        const own = arm ? smoothstep(0.3, 0.75, b.w[i]) : 1 - smoothstep(0.08, 0.6, b.w[i])
        const k = own * error * Math.max(0, 1 - ((y - target) / reach) ** 2) ** 2
        if (!k) continue
        // Both arms are sculpted alike; the tape goes round the right one.
        const axis = arm ? middle[0] * -Math.sign(x) : 0
        set(b, i, [axis + (x - axis) * (1 + k * (arm ? 1 : width)), y, middle[1] + (z - middle[1]) * (1 + k)])
      }
    }
  }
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

// The vertices on the open edges of a hair piece, each with its neighbours along the edge.
function open_edges(b: body, material: number) {
  const edges = new Map<string, number>()
  for (let k = 0; k < b.tri.length; k += 3) {
    for (let s = 0; s < 3; s++) {
      const a = b.tri[k + s]
      const c = b.tri[k + ((s + 1) % 3)]
      if (b.mat[a] !== material || b.mat[c] !== material) continue
      const key = a < c ? a + '/' + c : c + '/' + a
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  }
  const links = new Map<number, number[]>()
  for (const [key, uses] of edges) {
    if (uses !== 1) continue
    const [a, c] = key.split('/').map(Number)
    links.set(a, [...(links.get(a) ?? []), c])
    links.set(c, [...(links.get(c) ?? []), a])
  }
  return links
}

// Smooths those edges as curves and returns their vertices. The cap is two halves that meet along the
// parting: that seam is open too, but it is not an edge of the hair.
function smooth_edges(b: body, material: number) {
  const links = open_edges(b, material)
  const spot = (i: number) => get(b, i).map((x) => x.toFixed(3)).join('/')
  const spots = new Map<string, number>()
  for (const i of links.keys()) spots.set(spot(i), (spots.get(spot(i)) ?? 0) + 1)
  const rim = [...links.keys()].filter((i) => spots.get(spot(i)) === 1)
  for (let pass = 0; pass < 12; pass++) {
    const next = new Map<number, vec>()
    for (const i of rim) {
      const near = links.get(i)!
      if (near.length !== 2) continue
      const p = get(b, i)
      const avg = near.map((j) => get(b, j)).reduce((s, q) => s.map((x, d) => x + q[d] / 2) as vec, [0, 0, 0] as vec)
      next.set(i, p.map((x, d) => mix(x, avg[d], 0.5)) as vec)
    }
    for (const [i, p] of next) set(b, i, p)
  }
  return rim
}

// The ragged edge of the original hair cap becomes a smooth line, tucked into the scalp at the front and
// at the nape.
function tidy_hairline(b: body) {
  const front = smooth_edges(b, hair).filter((i) => b.pos[i * 3 + 2] > 0 || b.pos[i * 3 + 1] < 149)
  // Tuck the rim slightly towards the skull so it reads as hair growing out of the scalp.
  const scalp: number[] = []
  for (let k = 0; k < b.tri.length; k += 3) {
    const t = [b.tri[k], b.tri[k + 1], b.tri[k + 2]]
    if (t.every((i) => b.mat[i] === skin && b.pos[i * 3 + 1] > 138)) scalp.push(...t)
  }
  const geometry = new three.BufferGeometry()
  geometry.setAttribute('position', new three.Float32BufferAttribute(b.pos, 3))
  geometry.setIndex(scalp)
  const tree = new MeshBVH(geometry)
  const near = { point: new three.Vector3(), distance: 0, faceIndex: 0 }
  for (const i of front) {
    const p = get(b, i)
    tree.closestPointToPoint(new three.Vector3(...p), near)
    set(b, i, p.map((x, d) => mix(x, near.point.getComponent(d), 0.7)) as vec)
  }
}

// Straightens a level edge of the printed clothes: the distance to it, stored in `u`, follows the height
// again after the trunk has been reshaped. `cloth` is 1 when the garment is above the edge, -1 below.
function level_edge(b: body, height: number, cloth: number) {
  for (let i = 0; i < count(b); i++) {
    const over = b.pos[i * 3 + 1] - height
    if (torso(b, i)) b.u[i] = mix(cloth * over, b.u[i], smoothstep(1.5, 3, Math.abs(over)))
  }
}

// A small oval hollow in the belly.
function navel(b: body, height: number) {
  for (let i = 0; i < count(b); i++) {
    const [x, y, z] = get(b, i)
    if (!torso(b, i) || z < 5) continue
    const d = Math.hypot(x / 0.75, (y - height) / 1.15)
    if (d < 1.5) set(b, i, [x, y, z - 0.6 * Math.exp(-2.8 * d * d)])
  }
}

// His body, to go with the sculpted head: a lean, trained build under bare skin. Every volume is broad
// and fades out over several centimetres, so the surface stays continuous and nothing reads as a lump.
function sculpt_man_body(b: body) {
  const bare: filter = (b, i) => b.mat[i] === skin
  const front: filter = (b, i) => torso(b, i) && b.pos[i * 3 + 2] > 0
  densify(b, (x, y, z, arm) => {
    if (y > 160 || y < 66) return 9
    if (Math.hypot(x, y - 107.6) < 3 && z > 6) return 0.7
    if (arm < 0.5 && y > 116 && y < 157 && z > 0) return 1.4
    if (y > 140) return 1.9
    if (arm < 0.5 && y > 102 && z > 5) return 1.7
    return arm < 0.5 ? 2.4 : 2.8
  })
  // An even chest wall first, without the cones the source has at the nipples.
  const wall = chest_wall(b, (s, y) => y > 108 && y < 147 && Math.hypot(Math.abs(s) - 8.2, y - 128.6) > 4.2, 6)
  for (let i = 0; i < count(b); i++) {
    const [x, y, z] = get(b, i)
    if (!torso(b, i) || z < 0) continue
    const s = around(x, z)
    const ax = Math.abs(s)
    const r = Math.hypot(x, z - ribs.z)
    const own = smoothstep(109, 115, y) * (1 - smoothstep(139, 145, y)) * (1 - smoothstep(14, 19, ax)) * (1 - smoothstep(0.02, 0.24, b.w[i]))
    if (!own) continue
    let to = mix(r, wall(s, y), own)
    // Pectorals: a plate that thickens towards its lower outer edge and turns up into the armpit.
    const border = curve_at([[0, 125.6], [5, 124.7], [9, 125.2], [13, 127.6], [16.5, 131.5], [20, 137]], ax)
    const plate =
      smoothstep(border - 1.2, border + 2.4, y) *
      (1 - smoothstep(133, 147, y)) *
      (0.3 + 0.7 * smoothstep(0.2, 4.6, ax)) *
      (1 - smoothstep(13, 20, ax)) *
      (1 - smoothstep(0.02, 0.3, b.w[i]))
    to += 1.2 * plate
    const k = to / r
    set(b, i, [x * k, y, ribs.z + (z - ribs.z) * k])
  }
  // Silhouette: wider at the back muscles, narrower at the waist and the hips.
  contour(b, {
    side: [[62, 0], [74, -0.75], [84, -0.85], [94, -0.5], [104, -0.35], [112, -0.55], [119, -0.05], [128, 0.2], [138, 0.3], [143, 0]],
    front: [[78, 0], [88, -0.35], [98, -0.5], [106, -0.35], [114, 0]],
    back: [[70, 0], [84, 0.5], [92, 0.2], [100, 0], [106, -0.3], [114, -0.1], [126, 0.35], [138, 0.3], [147, 0]],
  })
  arm_contour(b, [[112, 0], [120, -0.1], [131, 0.05], [140, 0.4], [147, 0.25], [152, 0]])
  both((s) => {
    // Squarer shoulders: the outer end of the collarbone and the trapezius come up a little.
    move(b, [18 * s, 148, -0.5], [10, 9, 9], [0.35 * s, 1.0, 0], bare)
    move(b, [9 * s, 149, -2.2], [7, 5, 7], [0, 0.5, 0], bare)
    // The chest runs on into the front of the shoulder: fill the hollow the source leaves between them.
    swell(b, [13.6 * s, 137.5, 7], [6.5, 8.5, 6], 0.9, (b, i) => (b.mat[i] === skin ? 1 - smoothstep(0.35, 0.75, b.w[i]) : 0))
    // Biceps in front, triceps behind, and the forearm below the elbow.
    swell(b, [21.9 * s, 133.2, 3.6], [4.4, 9.5, 4.4], 0.45, bare)
    swell(b, [22.4 * s, 136, -4.6], [4.6, 10, 4.4], 0.4, bare)
    swell(b, [24.6 * s, 109.6, 2.2], [4.2, 9, 4.2], 0.4, bare)
    // Collarbones, with a soft hollow above.
    const clavicle: vec[] = [[1.8 * s, 145.6, 7.3], [6 * s, 146.3, 7.0], [10 * s, 147.4, 5.6], [14.5 * s, 148.9, 3.0]]
    tube(b, clavicle, 1.9, 0.42, front)
    tube(b, clavicle.map(([x, y, z]) => [x, y + 2.8, z - 1.2] as vec), 2.2, -0.38, front)
    // Shoulder blades and the long back muscles either side of the spine.
    swell(b, [9 * s, 136.5, -9.4], [6.5, 9.5, 4], 0.35, torso)
    tube(b, [[3.6 * s, 138, -8.8], [3.6 * s, 124, -9.8], [3.8 * s, 106, -9]], 3.4, 0.3, torso)
    // Outer edge of the rectus, down to the waistband.
    tube(b, [[6.6 * s, 121, 11.4], [7.2 * s, 113, 11.4], [6.6 * s, 104, 11.2]], 2.4, -0.42, front)
  })
  // The spine, the midline of the belly and the two faint lines across it.
  tube(b, [[0, 146, -7.8], [0, 126, -9.9], [0, 104, -9.6]], 2.4, -0.34, torso)
  tube(b, [[0, 122, 12.4], [0, 112, 12.3], [0, 104, 12]], 1.9, -0.42, front)
  for (const y of [119.4, 114])
    tube(b, [[-5.4, y + 0.5, 11.4], [-1.6, y, 12.4], [1.6, y, 12.4], [5.4, y + 0.5, 11.4]], 1.6, -0.26, front)
  // Run every volume into the next, most of all the chest into the shoulder.
  fair(
    b,
    ([x, y, z]) => smoothstep(123, 129, y) * (1 - smoothstep(143, 148, y)) * smoothstep(8.5, 12, Math.abs(x)) * smoothstep(0, 3, z),
    9,
  )
  fair(b, ([, y], i) => 0.9 * smoothstep(98, 103, y) * (1 - smoothstep(143, 147, y)) * (1 - smoothstep(0.1, 0.5, b.w[i])), 4.2)
  navel(b, 107.6)
  // The source has creased elbows and forearms.
  fair(b, ([, y], i) => smoothstep(0.5, 0.9, b.w[i]) * smoothstep(94, 100, y) * (1 - smoothstep(119, 123, y)), 5)
  fit_girths(b, 'man')
  level_edge(b, 104.2, -1)
}

function sculpt_man(b: body) {
  sculpt_man_body(b)
  const head: filter = (b, i) => b.mat[i] !== hair
  // Square, wider mandible with a defined angle.
  // It fades out behind the angle: the skin of the neck there must not move with the bone.
  const jaw: filter = (b, i) => (b.mat[i] === hair ? 0 : smoothstep(1.6, 4.6, b.pos[i * 3 + 2] + 0.35 * (b.pos[i * 3 + 1] - 156)))
  both((s) => move(b, [5.7 * s, 156.6, 3.2], [3.1, 3.4, 4.4], [0.7 * s, -0.3, 0], jaw))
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
  // An even neck under the jaw line, then what shows on a lean one: the muscle that runs from behind the
  // ear to the breastbone and the Adam's apple, both broad and low.
  fair(
    b,
    ([, y, z]) => {
      const top = mix(160, 153.4, smoothstep(0.5, 6, z))
      return smoothstep(143, 146.5, y) * (1 - smoothstep(top - 2.5, top, y))
    },
    11,
  )
  both((s) =>
    tube(b, [[6.3 * s, 157, 0.4], [5 * s, 153.5, 3.2], [3 * s, 149.4, 5.4], [1.5 * s, 146.4, 6.6]], 2.2, 0.24, (b, i) =>
      b.mat[i] === skin ? 1 - smoothstep(150, 155, b.pos[i * 3 + 1]) : 0,
    ),
  )
  swell(b, [0, 150.2, 6.6], [2.1, 2.6, 2.4], 0.5, head)
  fair(b, ([, y, z]) => smoothstep(143, 146, y) * (1 - smoothstep(151.5, 153.5, y)) * smoothstep(1, 4, z), 4)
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
  lower_lashes(b, 0.5)
  short_cut(b)
}

// Round, full breasts, held by the sports top. The cones of the source are taken off down to the chest
// wall, and a new volume grows from a wide base on the ribs: a long, gentle slope above, a full and
// even lower pole that stops above the band, and a soft valley where the fabric spans the middle.
// The cups of the top follow because they are painted on the skin mesh.
const bust = {
  // Centre of the base: distance from the midline along the ribs, and height.
  centre: [8.4, 121.2],
  inner: 8.3,
  outer: 9.6,
  upper: 12,
  lower: 7.4,
  forward: 5.9,
}
function round_bust(b: body) {
  const [cs, cy] = bust.centre
  // Distance to the centre of a breast, 1 at the edge of its base.
  const reach = (s: number, y: number) =>
    Math.hypot((s - cs) / (s < cs ? bust.inner : bust.outer), (y - cy) / (y < cy ? bust.lower : bust.upper))
  const wall = chest_wall(b, (s, y) => y > 106 && y < 139 && reach(Math.max(Math.abs(s), 3.5), y) > 0.97, 1.5)
  const rise = (d: number) => (d >= 1 ? 0 : (1 - d ** 2.7) ** 1.35)
  for (let i = 0; i < count(b); i++) {
    const [x, y, z] = get(b, i)
    if (!torso(b, i) || z < 0) continue
    const s = around(x, z)
    const near = reach(Math.abs(s), y)
    const own = (1 - smoothstep(0.95, 1.2, near)) * (1 - smoothstep(0.05, 0.3, b.w[i]))
    if (!own) continue
    const r = Math.hypot(x, z - ribs.z)
    const k = mix(r, wall(s, y), own) / r
    const base: vec = [x * k, y, ribs.z + (z - ribs.z) * k]
    // Smooth maximum of both sides, so they meet in a valley and not in a crease.
    const [a, c] = [rise(near), rise(reach(-Math.abs(s), y))]
    // The fabric is stretched from one cup to the other and does not follow the skin down between them.
    const span = 0.6 * rise(Math.abs(y - cy) / (y < cy ? bust.lower : bust.upper)) * (1 - smoothstep(3, 8.5, Math.abs(s)))
    const h = (bust.forward * Math.log(Math.exp(6 * a) + Math.exp(6 * c) + Math.exp(6 * span) - 2)) / 6
    // Each points forwards and a little outwards, whatever way the ribs under it face.
    const side = Math.sign(x) * 0.3 * smoothstep(0, 9, Math.abs(s))
    const length = Math.hypot(side, 1)
    set(b, i, [base[0] + (side / length) * h * own, base[1], base[2] + h * own / length])
  }
}

// Eyelashes: the lower ones are a solid sheet that read as a dark band under the eye. Drawing them in
// towards the eyeball leaves a fine line along the lid.
function lower_lashes(b: body, keep: number) {
  const eye = 1
  both((sign) => {
    const ball = [...Array(count(b)).keys()].filter((i) => b.mat[i] === eye && b.pos[i * 3] * sign > 0)
    const middle = [0, 1].map((d) => {
      const line = ball.map((i) => b.pos[i * 3 + d])
      return (Math.min(...line) + Math.max(...line)) / 2
    })
    const front = Math.max(...ball.map((i) => b.pos[i * 3 + 2]))
    const radius = 1.25
    const centre: vec = [middle[0], middle[1], front - radius]
    for (let i = 0; i < count(b); i++) {
      const p = get(b, i)
      if (b.mat[i] !== 2 || p[0] * sign < 0 || p[1] > centre[1] - 0.12) continue
      const d = p.map((x, k) => x - centre[k])
      const far = Math.hypot(...d)
      const to = (radius + 0.1 + Math.max(0, far - radius - 0.1) * keep) / far
      if (to < 1) set(b, i, p.map((_, k) => centre[k] + d[k] * to) as vec)
    }
  })
}

// Her body: the source is broad in the shoulders and straight in the waist. The contour draws one long
// curve from the ribs to the hips, a flat belly and slimmer arms and legs, still an athletic build.
function sculpt_woman_body(b: body) {
  densify(b, (x, y, z, arm) => {
    if (y > 147 || y < 14) return 9
    if (Math.hypot(x, y - 99.2) < 3 && z > 6) return 0.7
    if (arm < 0.5 && y > 108 && y < 136 && z > 0) return 1.25
    if (arm < 0.5 && y > 90 && y < 146) return 1.8
    return 2.4
  })
  fair(b, ([, y], i) => 0.9 * smoothstep(84, 92, y) * (1 - smoothstep(138, 143, y)) * (1 - smoothstep(0.1, 0.5, b.w[i])), 5)
  round_bust(b)
  // The fabric between the cups lies flat.
  fair(b, ([x, y, z]) => (z > 4 ? (1 - smoothstep(2.5, 5.5, Math.abs(x))) * smoothstep(109, 114, y) * (1 - smoothstep(130, 135, y)) : 0), 11)
  contour(b, {
    side: [[18, 0], [30, -0.3], [44, -0.15], [60, -0.45], [72, -0.1], [84, 0.3], [92, 0.25], [99, -0.6], [107, -1.7], [113, -1.0], [119, 0], [126, 0.1], [138, -0.1], [142, -0.3], [146, -0.2]],
    front: [[40, 0], [58, -0.4], [74, -0.2], [84, -0.5], [92, -1.1], [99, -1.0], [107, -0.7], [113, -0.35], [118, 0]],
    back: [[18, 0], [30, -0.2], [44, 0], [60, -0.3], [72, 0], [84, 0.6], [92, 0.45], [100, -0.1], [106, -0.45], [113, -0.3], [122, 0]],
  })
  arm_contour(b, [[96, 0], [108, -0.15], [118, 0], [124, -0.2], [130, -0.85], [136, -1.0], [141, -0.3], [146, 0]])
  both((s) => {
    // Narrower shoulders.
    move(b, [19.5 * s, 132, 0], [10, 15, 11], [-0.95 * s, -0.1, 0], (b, i) => b.mat[i] === skin)
    // The hollow of the waist beside the belly, and the collarbones.
    tube(b, [[6 * s, 112, 10], [6.6 * s, 104, 10.5], [6.2 * s, 96, 10]], 3, -0.3, torso)
    const clavicle: vec[] = [[1.7 * s, 134.6, 6.0], [5.5 * s, 135.3, 5.8], [9.2 * s, 136.3, 4.6], [13 * s, 137.3, 2.2]]
    tube(b, clavicle, 1.7, 0.3, torso)
    tube(b, clavicle.map(([x, y, z]) => [x, y + 2.5, z - 1.1] as vec), 2, -0.28, torso)
  })
  tube(b, [[0, 112, 12.6], [0, 105, 12.8], [0, 99, 12.4]], 2, -0.3, torso)
  tube(b, [[0, 134, -7], [0, 118, -6.4], [0, 100, -5]], 2.4, -0.25, torso)
  navel(b, 99.2)
  fit_girths(b, 'woman', 0.45)
  level_edge(b, 96.9, -1)
  level_edge(b, 111.5, 1)
}

function sculpt_woman(b: body) {
  sculpt_woman_body(b)
  // Fuller lips and the corners of the mouth a little up: a calm, friendly face.
  stretch(b, [0, 146.75, 13.6], [2.6, 1.3, 1.8], [1.02, 1.16, 1.03], (b, i) => b.mat[i] === skin)
  both((s) => move(b, [2.2 * s, 146.8, 12], [1.5, 1.1, 1.8], [0.05 * s, 0.17, -0.03], (b, i) => b.mat[i] === skin))
  lower_lashes(b, 0.3)
  // The crests of the bun were cut in sawteeth.
  const seams = open_edges(b, bun)
  relax(b, (_, i) => (b.mat[i] === bun && !seams.has(i) ? 0.8 : 0), 14)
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
