import type { mesh_data } from './mesh'

// The sculpted meshes keep the face, hands and feet dense and leave the limbs and trunk with edges of
// two or three centimetres, which show as a polygonal outline in a close view and are too coarse for the
// skinfold. This splits those edges in the browser, so the download stays small.
//
// Each new vertex sits on a cubic through the ends of its edge that leaves both along the surface (the
// edge curve of a PN triangle). It depends on the edge alone, so triangles that share an edge agree on
// it and no cracks open.

// Longest edge left on the skin, in centimetres: finer at the back of the right arm, where the fold is
// lifted. `fold` is the height of the midpoint of the arm.
const coarse = 1.15
const fine = 0.5
function longest(x: number, y: number, z: number, arm: number, fold: number) {
  return arm > 0.5 && x < 0 && z < 2 && Math.abs(y - fold - 1) < 8 ? fine : coarse
}

// Unit normals, shared by the vertices that sit on the same point, so seams curve the same on both sides.
function smooth_normals(positions: ArrayLike<number>, indices: ArrayLike<number>, count: number) {
  const normals = new Float64Array(count * 3)
  for (let k = 0; k < indices.length; k += 3) {
    const [a, b, c] = [indices[k] * 3, indices[k + 1] * 3, indices[k + 2] * 3]
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (const at of [a, b, c]) {
      normals[at] += nx
      normals[at + 1] += ny
      normals[at + 2] += nz
    }
  }
  const first = new Map<string, number>()
  const owner = new Uint32Array(count)
  for (let i = 0; i < count; i++) {
    const key = positions[i * 3] + '/' + positions[i * 3 + 1] + '/' + positions[i * 3 + 2]
    const known = first.get(key)
    if (known === undefined) {
      first.set(key, i)
      owner[i] = i
    } else {
      owner[i] = known
      for (let j = 0; j < 3; j++) normals[known * 3 + j] += normals[i * 3 + j]
    }
  }
  for (let i = 0; i < count; i++) {
    const at = owner[i] * 3
    if (owner[i] === i) {
      const l = Math.hypot(normals[at], normals[at + 1], normals[at + 2]) || 1
      for (let j = 0; j < 3; j++) normals[at + j] /= l
    } else for (let j = 0; j < 3; j++) normals[i * 3 + j] = normals[at + j]
  }
  return normals
}

// `limit` gives the longest edge allowed at a point: the sculpting script passes its own.
type limit = (x: number, y: number, z: number, arm: number) => number
export function refine(
  data: mesh_data,
  fold: number,
  rounds = 3,
  limit: limit = (x, y, z, arm) => longest(x, y, z, arm, fold),
): mesh_data {
  const count = data.positions.length / 3
  const positions = Array.from(data.positions)
  const details = Array.from(data.details)
  const shade = Array.from(data.shade)
  const normals = Array.from(smooth_normals(data.positions, data.indices, count))
  let indices: number[] = Array.from(data.indices)

  // The new vertex in the middle of the edge from i to j, or -1 when the edge is short enough.
  function split(i: number, j: number, middle: Map<number, number>) {
    if (details[i * 4] !== 0 || details[j * 4] !== 0) return -1
    // The same order for both triangles, and for both copies of a seam, keeps the arithmetic identical.
    for (let k = 0; k < 3; k++) {
      const d = positions[i * 3 + k] - positions[j * 3 + k]
      if (d < 0) break
      if (d > 0) {
        ;[i, j] = [j, i]
        break
      }
    }
    const [a, b] = [i * 3, j * 3]
    const ex = positions[b] - positions[a], ey = positions[b + 1] - positions[a + 1], ez = positions[b + 2] - positions[a + 2]
    const mx = positions[a] + ex / 2, my = positions[a + 1] + ey / 2, mz = positions[a + 2] + ez / 2
    if (Math.hypot(ex, ey, ez) <= limit(mx, my, mz, (details[i * 4 + 3] + details[j * 4 + 3]) / 2)) return -1
    const key = Math.min(i, j) * 4194304 + Math.max(i, j)
    const known = middle.get(key)
    if (known !== undefined) return known
    // Along a crease the normals disagree and a curve would overshoot: flatten it out there.
    const agree = normals[a] * normals[b] + normals[a + 1] * normals[b + 1] + normals[a + 2] * normals[b + 2]
    const bend = Math.min(1, Math.max(0, (agree - 0.35) / 0.4)) / 8
    const wa = (ex * normals[a] + ey * normals[a + 1] + ez * normals[a + 2]) * bend
    const wb = (ex * normals[b] + ey * normals[b + 1] + ez * normals[b + 2]) * bend
    const at = positions.length / 3
    positions.push(
      mx - wa * normals[a] + wb * normals[b],
      my - wa * normals[a + 1] + wb * normals[b + 1],
      mz - wa * normals[a + 2] + wb * normals[b + 2],
    )
    const nx = normals[a] + normals[b], ny = normals[a + 1] + normals[b + 1], nz = normals[a + 2] + normals[b + 2]
    const l = Math.hypot(nx, ny, nz) || 1
    normals.push(nx / l, ny / l, nz / l)
    for (let k = 0; k < 4; k++) details.push((details[i * 4 + k] + details[j * 4 + k]) / 2)
    for (let k = 0; k < 3; k++) shade.push((shade[a + k] + shade[b + k]) / 2)
    middle.set(key, at)
    return at
  }
  const apart = (i: number, j: number) =>
    Math.hypot(positions[i * 3] - positions[j * 3], positions[i * 3 + 1] - positions[j * 3 + 1], positions[i * 3 + 2] - positions[j * 3 + 2])

  for (let round = 0; round < rounds; round++) {
    const middle = new Map<number, number>()
    const next: number[] = []
    for (let k = 0; k < indices.length; k += 3) {
      const v = [indices[k], indices[k + 1], indices[k + 2]]
      const m = [split(v[0], v[1], middle), split(v[1], v[2], middle), split(v[2], v[0], middle)]
      const cuts = +(m[0] >= 0) + +(m[1] >= 0) + +(m[2] >= 0)
      if (cuts === 0) next.push(v[0], v[1], v[2])
      else if (cuts === 3) next.push(v[0], m[0], m[2], m[0], v[1], m[1], m[2], m[1], v[2], m[0], m[1], m[2])
      else if (cuts === 1) {
        const s = m.findIndex((x) => x >= 0)
        const [a, b, c] = [v[s], v[(s + 1) % 3], v[(s + 2) % 3]]
        next.push(a, m[s], c, m[s], b, c)
      } else {
        // Two cut edges meet at b: take off that corner and split the remaining quad on its short diagonal.
        const s = m.findIndex((x) => x < 0)
        const [c, a, b] = [v[s], v[(s + 1) % 3], v[(s + 2) % 3]]
        const [ab, bc] = [m[(s + 1) % 3], m[(s + 2) % 3]]
        next.push(ab, b, bc)
        if (apart(c, ab) < apart(a, bc)) next.push(c, a, ab, c, ab, bc)
        else next.push(c, a, bc, a, ab, bc)
      }
    }
    indices = next
    if (!middle.size) break
  }
  return {
    positions: Float32Array.from(positions),
    details: Float32Array.from(details),
    shade: Float32Array.from(shade),
    indices: Uint32Array.from(indices),
  }
}
