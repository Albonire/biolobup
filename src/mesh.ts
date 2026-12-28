import type { model_id } from './protocol'

export type mesh_data = {
  positions: Float32Array
  details: Float32Array
  shade: Float32Array
  indices: Uint16Array | Uint32Array
}

// Sculpted meshes start with this tag ("AL" + format 2). The tagless legacy layout is the source format.
export const mesh_magic = 0x32004c41
export const position_scale = 150
export const detail_scale = 1000

// Each vertex stores XYZ, material, two surface coordinates, right/left arm weight and, in the
// sculpted format, baked ambient occlusion, surface curvature and a tint mask (beard shadow).
export function parse_body(buffer: ArrayBuffer): mesh_data {
  const header = new Uint32Array(buffer, 0, 4)
  const tagged = header[0] === mesh_magic
  const [count, triangles] = tagged ? [header[1], header[2]] : [header[0], header[1]]
  const stride = tagged ? header[3] : 7
  const start = tagged ? 16 : 8
  const data = new Int16Array(buffer, start, count * stride)
  const positions = new Float32Array(count * 3)
  const details = new Float32Array(count * 4)
  const shade = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const at = i * stride
    for (let j = 0; j < 3; j++) positions[i * 3 + j] = data[at + j] / position_scale
    details[i * 4] = data[at + 3]
    for (let j = 1; j <= 3; j++) details[i * 4 + j] = data[at + 3 + j] / detail_scale
    shade[i * 3] = stride > 7 ? data[at + 7] / detail_scale : 1
    shade[i * 3 + 1] = stride > 8 ? data[at + 8] / detail_scale : 0
    shade[i * 3 + 2] = stride > 9 ? data[at + 9] / detail_scale : 0
  }
  const indices = new Uint16Array(buffer, start + count * stride * 2, triangles * 3)
  return { positions, details, shade, indices }
}

const cache = new Map<model_id, Promise<mesh_data>>()
const progress = new Map<model_id, number>()
const listeners = new Set<(model: model_id, share: number) => void>()

// Download share (0 to 1) of a model, for loading indicators.
export function watch_download(listener: (model: model_id, share: number) => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const download_share = (model: model_id) => progress.get(model) ?? 0

async function read_with_progress(model: model_id, response: Response) {
  // With a compressed transfer the length counts encoded bytes while the stream yields decoded ones,
  // so the share would be wrong: the loader then shows an indeterminate bar instead.
  const encoding = response.headers.get('content-encoding')
  const total = encoding && encoding !== 'identity' ? 0 : Number(response.headers.get('content-length')) || 0
  if (!response.body || !total) return response.arrayBuffer()
  const bytes = new Uint8Array(total)
  const reader = response.body.getReader()
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    // Guard against a length header that understates the body.
    if (received + value.length > bytes.length) return concat(bytes.subarray(0, received), value, reader)
    bytes.set(value, received)
    received += value.length
    progress.set(model, received / total)
    for (const listener of listeners) listener(model, received / total)
  }
  return bytes.buffer.slice(0, received)
}

async function concat(head: Uint8Array, next: Uint8Array, reader: ReadableStreamDefaultReader<Uint8Array>) {
  const parts = [head.slice(), next]
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
  }
  return new Blob(parts as BlobPart[]).arrayBuffer()
}

// Bodies that are ready, for a step that opens with its model already in memory.
const loaded = new Map<model_id, mesh_data>()
export const loaded_body = (model: model_id) => loaded.get(model)

function prepare_body(model: model_id, buffer: ArrayBuffer) {
  return new Promise<mesh_data>((resolve, reject) => {
    const here = () => import('./prepare.ts').then(({ prepare }) => resolve(prepare(model, buffer))).catch(reject)
    try {
      const worker = new Worker(new URL('./body_worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<mesh_data>) => {
        resolve(event.data)
        worker.terminate()
      }
      worker.onerror = () => {
        worker.terminate()
        void here()
      }
      // Copied, not transferred: the page still needs it if the worker fails.
      worker.postMessage({ model, buffer })
    } catch {
      void here()
    }
  })
}

export function fetch_body(model: model_id) {
  if (!cache.has(model)) {
    const request = fetch('/' + model + '.bin').then(async (response) => {
      if (!response.ok) throw new Error('Model unavailable')
      const body = await prepare_body(model, await read_with_progress(model, response))
      loaded.set(model, body)
      progress.set(model, 1)
      for (const listener of listeners) listener(model, 1)
      return body
    })
    cache.set(model, request)
    request.catch(() => {
      cache.delete(model)
      progress.delete(model)
    })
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
