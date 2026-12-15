import type { model_id } from './protocol'

export type mesh_data = { positions: Float32Array; details: Float32Array; indices: Uint16Array }

const cache = new Map<model_id, Promise<mesh_data>>()

export function fetch_body(model: model_id) {
  if (!cache.has(model)) {
    const request = fetch('/' + model + '.bin').then(async (response) => {
      if (!response.ok) throw new Error('Model unavailable')
      const buffer = await response.arrayBuffer()
      const [count, triangles] = new Uint32Array(buffer, 0, 2)
      // Each vertex stores XYZ, material, two surface coordinates and right/left arm weight.
      const data = new Int16Array(buffer, 8, count * 7)
      const positions = new Float32Array(count * 3)
      const details = new Float32Array(count * 4)
      for (let i = 0; i < count; i++) {
        for (let j = 0; j < 3; j++) positions[i * 3 + j] = data[i * 7 + j] / 150
        details[i * 4] = data[i * 7 + 3]
        for (let j = 1; j <= 3; j++) details[i * 4 + j] = data[i * 7 + 3 + j] / 1000
      }
      return { positions, details, indices: new Uint16Array(buffer, 8 + count * 14, triangles * 3) }
    })
    cache.set(model, request)
    request.catch(() => cache.delete(model))
  }
  return cache.get(model)!
}

export type point = [number, number]

const contours = new WeakMap<mesh_data, Map<string, point[]>>()

export function section(data: mesh_data, height: number, arm: boolean) {
  let recent = contours.get(data)
  if (!recent) {
    recent = new Map()
    contours.set(data, recent)
  }
  const key = (arm ? 'arm/' : 'torso/') + height
  const known = recent.get(key)
  if (known) {
    // Refresh the entry so the target level survives long drags.
    recent.delete(key)
    recent.set(key, known)
    return known
  }
  const points = slice_mesh(data, height, arm)
  if (recent.size >= 16) recent.delete(recent.keys().next().value!)
  recent.set(key, points)
  return points
}

function cross(a: point, b: point, c: point) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

// A taut tape bridges concavities. Slice the mesh at the selected level and trace its convex hull.
function slice_mesh({ positions, details, indices }: mesh_data, height: number, arm: boolean) {
  const points: point[] = []
  for (let k = 0; k < indices.length; k += 3) {
    const above = positions[indices[k] * 3 + 1] > height
    if (
      (positions[indices[k + 1] * 3 + 1] > height) === above &&
      (positions[indices[k + 2] * 3 + 1] > height) === above
    ) continue
    for (let side = 0; side < 3; side++) {
      const i = indices[k + side],
        j = indices[k + ((side + 1) % 3)]
      const bottom = positions[i * 3 + 1],
        top = positions[j * 3 + 1]
      if (bottom > height || top <= height) continue
      const t = (height - bottom) / (top - bottom)
      const x = positions[i * 3] * (1 - t) + positions[j * 3] * t
      const is_arm = details[i * 4 + 3] * (1 - t) + details[j * 4 + 3] * t > 0.48
      if (is_arm === arm && (!arm || x < 0)) {
        points.push([x, positions[i * 3 + 2] * (1 - t) + positions[j * 3 + 2] * t])
      }
      break
    }
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const hull: point[] = []
  for (let i = 0; i < 2; i++) {
    const start = hull.length
    for (const p of points) {
      while (hull.length > start + 1 && cross(hull[hull.length - 2], hull[hull.length - 1], p) <= 0)
        hull.pop()
      hull.push(p)
    }
    hull.pop()
    points.reverse()
  }
  return hull
}

export function circumference(points: point[]) {
  return points.reduce((length, [x, z], i) => {
    const next = points[(i + 1) % points.length]
    return length + Math.hypot(x - next[0], z - next[1])
  }, 0)
}
