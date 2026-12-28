// Procedural examiner's hand. The surface is the zero set of a smooth signed distance field built
// from round cones (fingers, thumb, forearm) and a tapered slab (palm), meshed with surface nets.
// Every vertex is bound to one or two bones, so the hand can be posed on the CPU.
//
// Rest frame of the left hand, in centimetres: the wrist is at the origin, the fingers point to -y,
// the palm faces +z and the thumb lies on the +x side. The right hand is the mirror image.

export type vec = [number, number, number]

const sub = (a: vec, b: vec): vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: vec, b: vec): vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: vec, s: number): vec => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a: vec, b: vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: vec, b: vec): vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const length = (a: vec) => Math.hypot(a[0], a[1], a[2])
const unit = (a: vec): vec => scale(a, 1 / (length(a) || 1))
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

function smin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}

export type bone = {
  parent: number
  head: vec
  tail: vec
  radii: [number, number]
  // Flexion turns the segment towards its pulp; spread turns it sideways.
  flex: vec
  spread: vec
  // Direction the fleshy pad faces at rest; the nail faces the other way.
  pulp: vec
  kind: 'arm' | 'palm' | 'finger' | 'thumb'
}

// Finger joints, from knuckle to tip, with the radius at each joint.
const finger_specs: { base: vec; lengths: number[]; radii: number[]; splay: number }[] = [
  { base: [2.62, -9.35, 0.05], lengths: [4.15, 2.45, 2.0], radii: [0.96, 0.86, 0.74, 0.6], splay: 0.07 },
  { base: [0.86, -9.62, -0.02], lengths: [4.55, 2.85, 2.1], radii: [0.99, 0.89, 0.76, 0.62], splay: 0.0 },
  { base: [-0.92, -9.42, 0.0], lengths: [4.25, 2.7, 2.0], radii: [0.93, 0.83, 0.71, 0.58], splay: -0.07 },
  { base: [-2.62, -8.72, 0.12], lengths: [3.35, 2.05, 1.8], radii: [0.82, 0.73, 0.63, 0.52], splay: -0.17 },
]

export function skeleton(): bone[] {
  const bones: bone[] = []
  bones.push({
    parent: -1,
    head: [0, 13, -0.2],
    tail: [0, 0.4, 0],
    radii: [3.05, 2.78],
    flex: [-1, 0, 0],
    spread: [0, 0, 1],
    pulp: [0, 0, 1],
    kind: 'arm',
  })
  bones.push({
    parent: 0,
    head: [0, 0, 0],
    tail: [0.2, -9.4, 0],
    radii: [2.4, 2.4],
    flex: [-1, 0, 0],
    spread: [0, 0, 1],
    pulp: [0, 0, 1],
    kind: 'palm',
  })
  for (const spec of finger_specs) {
    let head = spec.base
    const dir = unit([Math.sin(spec.splay), -Math.cos(spec.splay), 0])
    let parent = 1
    spec.lengths.forEach((len, i) => {
      const tail = add(head, scale(dir, len))
      bones.push({
        parent,
        head,
        tail,
        radii: [spec.radii[i], spec.radii[i + 1]],
        flex: unit(cross(dir, [0, 0, 1])),
        spread: [0, 0, 1],
        pulp: [0, 0, 1],
        kind: 'finger',
      })
      parent = bones.length - 1
      head = tail
    })
  }
  // Thumb: metacarpal from the base of the palm, then the two phalanges.
  const thumb: vec[] = [
    [2.15, -1.55, 0.95],
    [4.55, -4.85, 2.05],
    [5.65, -7.75, 2.75],
    [6.15, -10.05, 3.2],
  ]
  const thumb_radii = [1.3, 1.06, 0.94, 0.74]
  // At rest the thumb pad faces the side of the index finger and a little forward.
  const pulp: vec = unit([-0.55, 0.05, 0.84])
  for (let i = 0; i < 3; i++) {
    const dir = unit(sub(thumb[i + 1], thumb[i]))
    const facing = unit(sub(pulp, scale(dir, dot(pulp, dir))))
    bones.push({
      parent: i === 0 ? 1 : bones.length - 1,
      head: thumb[i],
      tail: thumb[i + 1],
      radii: [thumb_radii[i], thumb_radii[i + 1]],
      // The base of the thumb swings in front of the palm (opposition) and sideways (abduction);
      // the two phalanges curl towards the pad.
      flex: i === 0 ? [0, -1, 0] : unit(cross(dir, facing)),
      spread: i === 0 ? [0, 0, 1] : unit(cross(cross(dir, facing), dir)),
      pulp: facing,
      kind: 'thumb',
    })
  }
  return bones
}

export const finger_bones = { index: [2, 3, 4], middle: [5, 6, 7], ring: [8, 9, 10], little: [11, 12, 13], thumb: [14, 15, 16] }

// The field is a list of primitives, evaluated with scalar arithmetic (it runs millions of times).
type cone = { kind: 0; ax: number; ay: number; az: number; bx: number; by: number; bz: number
  ra: number; rb: number; l2: number; rr: number; a2: number; il2: number; squash: number }
type blob = { kind: 1; cx: number; cy: number; cz: number; rx: number; ry: number; rz: number }
type slab = { kind: 2 }
type primitive = (cone | blob | slab) & { sx: number; sy: number; sz: number; sr: number }

function make_cone(a: vec, b: vec, ra: number, rb: number, squash = 1): primitive {
  const ba = sub(b, a)
  const l2 = dot(ba, ba)
  const rr = ra - rb
  const c = scale(add(a, b), 0.5)
  return {
    kind: 0, ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2], ra, rb, l2, rr,
    a2: l2 - rr * rr, il2: 1 / l2, squash,
    sx: c[0], sy: c[1], sz: c[2], sr: Math.sqrt(l2) / 2 + Math.max(ra, rb),
  }
}
function make_blob(c: vec, r: vec): primitive {
  return { kind: 1, cx: c[0], cy: c[1], cz: c[2], rx: r[0], ry: r[1], rz: r[2],
    sx: c[0], sy: c[1], sz: c[2], sr: Math.max(...r) }
}

// Inigo Quilez's round cone: a capsule whose radius changes from ra at a to rb at b.
function cone_at(c: cone, px: number, py: number, pz: number) {
  const ax = px - c.ax
  const ay = py - c.ay
  const az = (pz - c.az) * c.squash
  const bx = c.bx - c.ax
  const by = c.by - c.ay
  const bz = c.bz - c.az
  const y = ax * bx + ay * by + az * bz
  const z = y - c.l2
  const xx = ax * c.l2 - bx * y
  const xy = ay * c.l2 - by * y
  const xz = az * c.l2 - bz * y
  const x2 = xx * xx + xy * xy + xz * xz
  const y2 = y * y * c.l2
  const z2 = z * z * c.l2
  const k = Math.sign(c.rr) * c.rr * c.rr * x2
  let d
  if (Math.sign(z) * c.a2 * z2 > k) d = Math.sqrt(x2 + z2) * c.il2 - c.rb
  else if (Math.sign(y) * c.a2 * y2 < k) d = Math.sqrt(x2 + y2) * c.il2 - c.ra
  else d = (Math.sqrt(x2 * c.a2 * c.il2) + y * c.rr) * c.il2 - c.ra
  return c.squash === 1 ? d : d * 0.86
}
function blob_at(e: blob, px: number, py: number, pz: number) {
  const qx = (px - e.cx) / e.rx
  const qy = (py - e.cy) / e.ry
  const qz = (pz - e.cz) / e.rz
  const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz)
  const k1 = Math.sqrt((qx / e.rx) ** 2 + (qy / e.ry) ** 2 + (qz / e.rz) ** 2)
  return k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(e.rx, e.ry, e.rz)
}
// Tapered slab of the palm: narrow at the wrist, widest across the knuckles, padded on the palmar side.
function slab_at(px: number, py: number, pz: number) {
  const t = smoothstep(0.4, -9.0, py)
  const qx = Math.abs(px - 0.15 - 0.2 * t) - (2.45 + 1.35 * t) + 0.85
  const qy = Math.abs(py + 4.75) - 4.85 + 0.85
  const qz = Math.abs(pz - 0.18 - 0.16 * t) - (0.82 + 0.28 * t) + 0.6
  const outside = Math.sqrt(Math.max(qx, 0) ** 2 + Math.max(qy, 0) ** 2 + Math.max(qz, 0) ** 2)
  return outside + Math.min(Math.max(qx, qy, qz), 0) - 0.72
}
function value_at(p: primitive, x: number, y: number, z: number) {
  return p.kind === 0 ? cone_at(p, x, y, z) : p.kind === 1 ? blob_at(p, x, y, z) : slab_at(x, y, z)
}
// Lower bound of a primitive's distance, from its bounding sphere.
function bound(p: primitive, x: number, y: number, z: number) {
  return Math.sqrt((x - p.sx) ** 2 + (y - p.sy) ** 2 + (z - p.sz) ** 2) - p.sr
}

// Each part blends into the running field with its own smoothness.
type part = { prim: primitive; k: number }
type chain = { parts: part[]; k: number; sx: number; sy: number; sz: number; sr: number }

function parts_for(bones: bone[]) {
  const per_bone: part[][] = bones.map(() => [])
  bones.forEach((b, i) => {
    if (b.kind === 'arm') per_bone[i].push({ prim: make_cone(b.head, b.tail, b.radii[0], b.radii[1], 1.32), k: 1.4 })
    else if (b.kind === 'palm') {
      per_bone[i].push({ prim: { kind: 2, sx: 0.3, sy: -4.75, sz: 0.2, sr: 6.6 }, k: 0 })
      per_bone[i].push({ prim: make_blob([2.35, -4.1, 1.15], [1.75, 2.55, 1.15]), k: 0.9 })
      per_bone[i].push({ prim: make_blob([-2.55, -5.6, 0.75], [1.15, 3.1, 0.82]), k: 0.7 })
      for (const spec of finger_specs)
        per_bone[i].push({
          prim: make_blob([spec.base[0], spec.base[1] + 0.35, spec.base[2] - 0.55], [0.78, 0.7, 0.62]),
          k: 0.45,
        })
      for (const spec of finger_specs.slice(0, 3))
        per_bone[i].push({
          prim: make_cone([spec.base[0] * 0.35, -1.4, -0.78], [spec.base[0], spec.base[1] + 1.0, -0.86], 0.17, 0.2),
          k: 0.42,
        })
    } else {
      per_bone[i].push({ prim: make_cone(b.head, b.tail, b.radii[0], b.radii[1]), k: 0.18 })
      if (tip_bones.includes(i)) {
        // Fleshy pad on the palmar side and a nail plate on the back.
        const dir = unit(sub(b.tail, b.head))
        const len = length(sub(b.tail, b.head))
        const back = dorsal(b)
        const r0 = b.radii[0]
        const r = b.radii[1]
        const pad_at = add(add(b.head, scale(dir, 0.62 * len)), scale(back, -0.22))
        per_bone[i].push({ prim: make_blob(pad_at, [r0 * 0.98, r0 * 1.05, r0 * 0.92]), k: 0.3 })
        const nail_at = add(add(b.head, scale(dir, 0.6 * len)), scale(back, r * 0.72))
        // The plate is a flat ellipsoid aligned with the finger: approximate with the rest axes.
        per_bone[i].push({ prim: make_blob(nail_at, oriented(dir, back, [r * 0.82, r * 1.25, r * 0.34])), k: 0.12 })
      }
    }
  })
  return per_bone
}

// Axis-aligned radii that best fit an ellipsoid oriented along the finger (fingers are near vertical at rest).
function oriented(dir: vec, back: vec, r: vec): vec {
  const side = unit(cross(dir, back))
  return [0, 1, 2].map((k) =>
    Math.sqrt((side[k] * r[0]) ** 2 + (dir[k] * r[1]) ** 2 + (back[k] * r[2]) ** 2),
  ) as vec
}

const tip_bones = [4, 7, 10, 13, 16]
const dorsal = (b: bone): vec => scale(b.pulp, -1)

function blend(parts: part[], x: number, y: number, z: number, start: number) {
  let d = start
  for (const { prim, k } of parts) {
    if (bound(prim, x, y, z) >= d + k) continue
    d = smin(d, value_at(prim, x, y, z), k)
  }
  return d
}

function make_field(bones: bone[]) {
  const per_bone = parts_for(bones)
  const palm_parts = per_bone[1].slice(1)
  const arm = per_bone[0][0]
  const chains: chain[] = [
    [2, 3, 4],
    [5, 6, 7],
    [8, 9, 10],
    [11, 12, 13],
    [14, 15, 16],
  ].map((ids) => {
    const parts = ids.flatMap((i) => per_bone[i])
    const xs = parts.map((p) => p.prim)
    const cx = xs.reduce((s, p) => s + p.sx, 0) / xs.length
    const cy = xs.reduce((s, p) => s + p.sy, 0) / xs.length
    const cz = xs.reduce((s, p) => s + p.sz, 0) / xs.length
    const r = Math.max(...xs.map((p) => Math.hypot(p.sx - cx, p.sy - cy, p.sz - cz) + p.sr))
    return { parts, k: ids[0] === 14 ? 1.1 : 0.62, sx: cx, sy: cy, sz: cz, sr: r }
  })
  const field = (x: number, y: number, z: number) => {
    let palm = blend(palm_parts, x, y, z, slab_at(x, y, z))
    if (bound(arm.prim, x, y, z) < palm + arm.k) palm = smin(palm, value_at(arm.prim, x, y, z), arm.k)
    let total = palm
    for (const c of chains) {
      if (Math.sqrt((x - c.sx) ** 2 + (y - c.sy) ** 2 + (z - c.sz) ** 2) - c.sr >= palm + c.k) continue
      const first = c.parts[0]
      const d = blend(c.parts.slice(1), x, y, z, value_at(first.prim, x, y, z))
      total = Math.min(total, smin(palm, d, c.k))
    }
    return total
  }
  // Field of one bone's own primitives, for the skin weights.
  const bone_field = (i: number, x: number, y: number, z: number) => {
    const parts = per_bone[i]
    return blend(parts.slice(1), x, y, z, value_at(parts[0].prim, x, y, z))
  }
  return { field, bone_field }
}

export type hand_mesh = {
  bones: bone[]
  positions: Float32Array
  normals: Float32Array
  // Two bones per vertex and the weight of the first; the second takes the rest.
  joints: Uint8Array
  weights: Float32Array
  // ao, curvature, nail (negative) for the ink shader.
  shade: Float32Array
  // Distance to the nearest finger joint (cm, signed along the finger) and the back of the hand (0 to 1).
  detail: Float32Array
  indices: Uint32Array
}

const neighbours = (bones: bone[], a: number, b: number) =>
  bones[a].parent === b || bones[b].parent === a

export function build_hand(step = 0.21): hand_mesh {
  const bones = skeleton()
  const { field, bone_field } = make_field(bones)
  const lo: vec = [-4.7, -20.8, -2.5]
  const hi: vec = [7.7, 9.5, 4.8]
  const nx = Math.ceil((hi[0] - lo[0]) / step) + 1
  const ny = Math.ceil((hi[1] - lo[1]) / step) + 1
  const nz = Math.ceil((hi[2] - lo[2]) / step) + 1
  const values = new Float32Array(nx * ny * nz)
  const id = (x: number, y: number, z: number) => x + nx * (y + ny * z)
  // Narrow band: a coarse pass finds the points far from the surface, which only need their sign.
  const coarse = 4
  const cx = Math.ceil(nx / coarse) + 1
  const cy = Math.ceil(ny / coarse) + 1
  const cz = Math.ceil(nz / coarse) + 1
  const rough = new Float32Array(cx * cy * cz)
  for (let z = 0; z < cz; z++)
    for (let y = 0; y < cy; y++)
      for (let x = 0; x < cx; x++)
        rough[x + cx * (y + cy * z)] = field(
          lo[0] + x * coarse * step,
          lo[1] + y * coarse * step,
          lo[2] + z * coarse * step,
        )
  const reach = coarse * step * 0.87 + 0.35
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const near = rough[Math.round(x / coarse) + cx * (Math.round(y / coarse) + cy * Math.round(z / coarse))]
        values[id(x, y, z)] =
          Math.abs(near) > reach ? near : field(lo[0] + x * step, lo[1] + y * step, lo[2] + z * step)
      }
  // Surface nets: one vertex per cell that the surface crosses.
  const cell = new Int32Array(nx * ny * nz).fill(-1)
  const points: number[] = []
  const corners = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
  ]
  const edges = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7],
    [0, 2],
    [1, 3],
    [4, 6],
    [5, 7],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ]
  // Offsets of the 8 cell corners in the value array.
  const offsets = corners.map(([a, b, c]) => a + nx * (b + ny * c))
  const v = new Float64Array(8)
  for (let z = 0; z < nz - 1; z++)
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        const base = id(x, y, z)
        let mask = 0
        for (let i = 0; i < 8; i++) {
          v[i] = values[base + offsets[i]]
          if (v[i] < 0) mask |= 1 << i
        }
        if (mask === 0 || mask === 255) continue
        let sx = 0
        let sy = 0
        let sz = 0
        let count = 0
        for (const [a, b] of edges) {
          if (v[a] < 0 === v[b] < 0) continue
          const t = v[a] / (v[a] - v[b])
          sx += corners[a][0] + (corners[b][0] - corners[a][0]) * t
          sy += corners[a][1] + (corners[b][1] - corners[a][1]) * t
          sz += corners[a][2] + (corners[b][2] - corners[a][2]) * t
          count++
        }
        cell[base] = points.length / 3
        points.push(lo[0] + (x + sx / count) * step, lo[1] + (y + sy / count) * step, lo[2] + (z + sz / count) * step)
      }
  const quads: number[] = []
  // The four cells around an edge along x, y and z, as offsets in the cell array.
  const rings = [
    [[0, 0, 0], [0, -1, 0], [0, -1, -1], [0, 0, -1]],
    [[0, 0, 0], [0, 0, -1], [-1, 0, -1], [-1, 0, 0]],
    [[0, 0, 0], [-1, 0, 0], [-1, -1, 0], [0, -1, 0]],
  ].map((ring) => ring.map(([a, b, c]) => a + nx * (b + ny * c)))
  const steps_along = [1, nx, nx * ny]
  for (let z = 1; z < nz - 1; z++)
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const base = id(x, y, z)
        const inside = values[base] < 0
        for (let axis = 0; axis < 3; axis++) {
          if (values[base + steps_along[axis]] < 0 === inside) continue
          const ring = rings[axis]
          const q0 = cell[base + ring[0]]
          const q1 = cell[base + ring[1]]
          const q2 = cell[base + ring[2]]
          const q3 = cell[base + ring[3]]
          if (q0 < 0 || q1 < 0 || q2 < 0 || q3 < 0) continue
          if (inside) quads.push(q0, q1, q2, q3)
          else quads.push(q0, q3, q2, q1)
        }
      }
  const count = points.length / 3
  const positions = new Float32Array(points)
  const at = (p: vec) => field(p[0], p[1], p[2])
  const gradient = (p: vec): vec => {
    const e = 0.03
    return unit([
      field(p[0] + e, p[1], p[2]) - field(p[0] - e, p[1], p[2]),
      field(p[0], p[1] + e, p[2]) - field(p[0], p[1] - e, p[2]),
      field(p[0], p[1], p[2] + e) - field(p[0], p[1], p[2] - e),
    ])
  }
  const normals = new Float32Array(count * 3)
  const joints = new Uint8Array(count * 2)
  const weights = new Float32Array(count)
  const shade = new Float32Array(count * 3)
  const detail = new Float32Array(count * 2)
  for (let i = 0; i < count; i++) {
    let p: vec = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    // A Newton step puts the vertex on the surface.
    let n = gradient(p)
    p = sub(p, scale(n, at(p)))
    n = gradient(p)
    positions.set(p, i * 3)
    normals.set(n, i * 3)
    // Ambient occlusion from the field: how much the surface closes in along the normal.
    let occlusion = 0
    for (let s = 1; s <= 4; s++) {
      const h = 0.26 * s
      occlusion += (h - Math.max(0, at(add(p, scale(n, h))))) / 2 ** s
    }
    const ao = Math.min(1, Math.max(0, 1 - 1.6 * occlusion))
    // Skin weights from the distance to each bone's own primitives.
    const fields = bones.map((_, j) => bone_field(j, p[0], p[1], p[2]))
    let first = 0
    for (let j = 1; j < bones.length; j++) if (fields[j] < fields[first]) first = j
    let second = -1
    for (let j = 0; j < bones.length; j++)
      if (j !== first && neighbours(bones, first, j) && (second < 0 || fields[j] < fields[second])) second = j
    const gap = second < 0 ? 9 : fields[second] - fields[first]
    const share = 0.5 * (1 - smoothstep(0, bones[first].kind === 'palm' ? 1.1 : 0.55, gap))
    joints[i * 2] = first
    joints[i * 2 + 1] = second < 0 ? first : second
    weights[i] = 1 - share
    // Nail plates: on the back of a fingertip, inside the plate ellipse.
    let nail = 0
    let joint = 9
    let back = 0
    const b = bones[first]
    if (b.kind === 'finger' || b.kind === 'thumb') {
      const dir = unit(sub(b.tail, b.head))
      const len = length(sub(b.tail, b.head))
      const along = dot(sub(p, b.head), dir)
      const top = dorsal(b)
      const side = unit(cross(dir, top))
      const rel = sub(p, b.head)
      const up = dot(rel, top)
      back = smoothstep(0.1, 0.7, dot(n, top))
      if (tip_bones.includes(first)) {
        const r = b.radii[1]
        const u = (along - 0.6 * len) / (r * 1.25)
        const w = dot(rel, side) / (r * 0.8)
        // A wide ramp, half way at the edge of the plate: the shader finds the edge between vertices.
        nail = back * Math.min(1, Math.max(0, 1.5 - Math.hypot(u, w))) * smoothstep(0.35 * r, 0.6 * r, up)
      }
      // Signed distance along the finger to the nearest joint, for the knuckle creases.
      joint = along < len / 2 ? along : along - len
      if (b.parent >= 0 && bones[b.parent].kind === 'palm' && along < len / 2) joint = 9
    }
    shade[i * 3] = ao
    shade[i * 3 + 2] = -nail
    detail[i * 2] = joint
    detail[i * 2 + 1] = back
  }
  // Curvature: how far each vertex sits from its neighbours along the normal.
  const sum = new Float32Array(count * 3)
  const seen = new Float32Array(count)
  const triangles: number[] = []
  for (let q = 0; q < quads.length; q += 4) {
    const [a, b, c, d] = quads.slice(q, q + 4)
    triangles.push(a, b, c, a, c, d)
    for (const [i, j] of [
      [a, b],
      [b, c],
      [c, d],
      [d, a],
    ]) {
      for (let k = 0; k < 3; k++) {
        sum[i * 3 + k] += positions[j * 3 + k]
        sum[j * 3 + k] += positions[i * 3 + k]
      }
      seen[i]++
      seen[j]++
    }
  }
  for (let i = 0; i < count; i++) {
    if (!seen[i]) continue
    let offset = 0
    for (let k = 0; k < 3; k++) offset += (sum[i * 3 + k] / seen[i] - positions[i * 3 + k]) * normals[i * 3 + k]
    shade[i * 3 + 1] = Math.max(-1, Math.min(1, offset / (step * 0.35)))
  }
  return { bones, positions, normals, joints, weights, shade, detail, indices: new Uint32Array(triangles) }
}

// Rotation of a vector about a unit axis (Rodrigues).
function rotate(v: vec, axis: vec, angle: number): vec {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const k = cross(axis, v)
  return add(add(scale(v, c), scale(k, s)), scale(axis, dot(axis, v) * (1 - c)))
}

// A pose gives each bone a flexion and a spread angle, in radians, relative to its parent.
export type pose = { flex: number[]; spread: number[] }

export function empty_pose(): pose {
  return { flex: new Array(17).fill(0), spread: new Array(17).fill(0) }
}

export function mix_pose(a: pose, b: pose, t: number): pose {
  return {
    flex: a.flex.map((v, i) => v + (b.flex[i] - v) * t),
    spread: a.spread.map((v, i) => v + (b.spread[i] - v) * t),
  }
}

// World transform of every bone as a 3x3 rotation (column vectors) and a translation.
export type frame = { r: [vec, vec, vec]; t: vec }

export function pose_frames(bones: bone[], pose: pose): frame[] {
  const frames: frame[] = []
  bones.forEach((b, i) => {
    const parent: frame = b.parent < 0 ? { r: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] } : frames[b.parent]
    // Local rotation about the joint, expressed in the rest frame.
    const local = (v: vec) => rotate(rotate(v, b.spread, pose.spread[i] ?? 0), b.flex, pose.flex[i] ?? 0)
    const apply = (f: frame, v: vec): vec => add(add(scale(f.r[0], v[0]), scale(f.r[1], v[1])), scale(f.r[2], v[2]))
    const r: [vec, vec, vec] = [
      apply(parent, local([1, 0, 0])),
      apply(parent, local([0, 1, 0])),
      apply(parent, local([0, 0, 1])),
    ]
    // The joint stays where the parent puts it: t = parent(head) - r * head.
    const joint = add(apply(parent, b.head), parent.t)
    const t = sub(joint, add(add(scale(r[0], b.head[0]), scale(r[1], b.head[1])), scale(r[2], b.head[2])))
    frames.push({ r, t })
  })
  return frames
}

export function transform(f: frame, p: vec): vec {
  return add(add(add(scale(f.r[0], p[0]), scale(f.r[1], p[1])), scale(f.r[2], p[2])), f.t)
}

// Linear blend skinning into the given output arrays.
export function skin(mesh: hand_mesh, frames: frame[], out_positions: Float32Array, out_normals: Float32Array) {
  const { positions, normals, joints, weights } = mesh
  const count = positions.length / 3
  for (let i = 0; i < count; i++) {
    const a = frames[joints[i * 2]]
    const b = frames[joints[i * 2 + 1]]
    const w = weights[i]
    const px = positions[i * 3]
    const py = positions[i * 3 + 1]
    const pz = positions[i * 3 + 2]
    const nx = normals[i * 3]
    const ny = normals[i * 3 + 1]
    const nz = normals[i * 3 + 2]
    for (let k = 0; k < 3; k++) {
      const pa = a.r[0][k] * px + a.r[1][k] * py + a.r[2][k] * pz + a.t[k]
      const pb = b.r[0][k] * px + b.r[1][k] * py + b.r[2][k] * pz + b.t[k]
      out_positions[i * 3 + k] = pa * w + pb * (1 - w)
      const na = a.r[0][k] * nx + a.r[1][k] * ny + a.r[2][k] * nz
      const nb = b.r[0][k] * nx + b.r[1][k] * ny + b.r[2][k] * nz
      out_normals[i * 3 + k] = na * w + nb * (1 - w)
    }
    const l = Math.hypot(out_normals[i * 3], out_normals[i * 3 + 1], out_normals[i * 3 + 2]) || 1
    out_normals[i * 3] /= l
    out_normals[i * 3 + 1] /= l
    out_normals[i * 3 + 2] /= l
  }
}

// Centre of a fingertip's pad in the posed hand.
export function pad(bones: bone[], frames: frame[], bone_index: number): vec {
  const b = bones[bone_index]
  const dir = unit(sub(b.tail, b.head))
  const len = length(sub(b.tail, b.head))
  const palmar = b.pulp
  const rest = add(add(b.head, scale(dir, 0.62 * len)), scale(palmar, b.radii[0] * 0.95))
  return transform(frames[bone_index], rest)
}
