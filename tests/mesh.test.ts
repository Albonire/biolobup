import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { section, fetch_body, circumference, parse_body, mesh_magic } from '../src/mesh.ts'
import { geometry, models } from '../src/protocol.ts'
import { refine } from '../src/refine.ts'

for (const model of ['woman', 'man'] as const) {
  test(model + ' | escala y perímetros de la malla 3D', async (context) => {
    const source = new URL('../public/' + model + '.bin', import.meta.url)
    const bytes = await readFile(source)
    context.mock.method(globalThis, 'fetch', async () => new Response(bytes))
    const mesh = await fetch_body(model)
    const { target: arm_height } = geometry(model, 5)
    const arm_section = section(mesh, arm_height, true)
    const torso_section = section(mesh, arm_height, false)
    assert.equal(section(mesh, arm_height, true), arm_section)
    assert.ok(circumference(torso_section) > circumference(arm_section))
    const heights = mesh.positions.filter((_, i) => i % 3 === 1)
    assert.ok(Math.abs(Math.max(...heights) - models[model].values[0]) < 0.1)
    assert.ok(Math.abs(Math.min(...heights)) < 0.1)
    for (let index = 3; index < 6; index++) {
      const { min, max, arm, target } = geometry(model, index)
      const expected = models[model].values[index]
      const perimeter = circumference(section(mesh, target, arm))
      assert.ok(Math.abs(perimeter - expected) < 0.5, String(perimeter))
      for (let y = min; y <= max; y += 0.5) {
        const points = section(mesh, y, arm)
        assert.ok(points.length > 4 && points.length < 512)
        if (arm) assert.ok(points.every(([x]) => x < 0))
        assert.ok(circumference(points) > expected * 0.65)
      }
    }
  })
}

for (const model of ['woman', 'man'] as const) {
  test(model + ' | formato esculpido con oclusión, curvatura y materiales', async () => {
    const bytes = await readFile(new URL('../public/' + model + '.bin', import.meta.url))
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    assert.equal(new Uint32Array(buffer, 0, 1)[0], mesh_magic)
    const mesh = parse_body(buffer)
    const count = mesh.positions.length / 3
    assert.ok(count < 65536, 'los índices de 16 bits alcanzan')
    assert.ok(mesh.indices.every((i) => i < count))
    const materials = new Set<number>()
    let open = 0
    let crevice = 0
    let beard = 0
    let toenails = 0
    for (let i = 0; i < count; i++) {
      materials.add(mesh.details[i * 4])
      const [ao, curve, tint] = [mesh.shade[i * 3], mesh.shade[i * 3 + 1], mesh.shade[i * 3 + 2]]
      assert.ok(ao >= 0 && ao <= 1 && curve >= -1 && curve <= 1 && tint >= -1 && tint <= 1)
      if (ao > 0.6) open++
      if (ao < 0.3) crevice++
      if (tint > 0.5) beard++
      if (tint < -0.5) toenails++
    }
    // Most of the surface is open; pockets such as armpits, ears and the scalp under the hair are dark.
    assert.ok(open / count > 0.55, 'superficie mayormente despejada')
    assert.ok(crevice / count > 0.02 && crevice / count < 0.35, 'pliegues ocluidos')
    assert.ok(toenails > 10, 'uñas de los pies')
    if (model === 'man') {
      assert.ok(materials.has(5) && !materials.has(3), 'corte corto en lugar del peinado recogido')
      assert.ok(beard > 200, 'sombra de barba')
    } else {
      assert.ok(materials.has(3) && materials.has(4) && materials.has(5), 'peinado, moño y capa bajo el pelo')
      assert.equal(beard, 0)
    }
  })
}

test('el refinado curva el contorno sin abrir grietas ni mover las medidas', async () => {
  // Every edge must still be shared by two triangles that run along it in opposite ways.
  const open_edges = ({ positions, indices }: { positions: Float32Array; indices: ArrayLike<number> }) => {
    const ids = new Map<string, number>()
    const id = (i: number) => {
      const key = positions[i * 3] + '/' + positions[i * 3 + 1] + '/' + positions[i * 3 + 2]
      if (!ids.has(key)) ids.set(key, ids.size)
      return ids.get(key)!
    }
    const edges = new Map<string, number>()
    for (let k = 0; k < indices.length; k += 3)
      for (let side = 0; side < 3; side++) {
        const a = id(indices[k + side])
        const b = id(indices[k + ((side + 1) % 3)])
        if (a === b) continue
        const key = Math.min(a, b) + '_' + Math.max(a, b)
        edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1))
      }
    return [...edges.values()].filter((n) => n !== 0).length
  }
  for (const model of ['woman', 'man'] as const) {
    const file = await readFile(new URL('../public/' + model + '.bin', import.meta.url))
    const source = parse_body(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer)
    const { target } = geometry(model, 2)
    const body = refine(source, target)
    assert.ok(body.positions.length > source.positions.length * 1.3, 'más vértices')
    assert.equal(open_edges(body), open_edges(source), model + ': aristas abiertas')
    for (const index of [3, 4, 5]) {
      const { target: level, arm } = geometry(model, index)
      const change = circumference(section(body, level, arm)) - circumference(section(source, level, arm))
      assert.ok(Math.abs(change) < 0.4, model + ' ' + index + ': ' + change.toFixed(2) + ' cm')
    }
    // The skin at the fold is fine enough to be lifted between two fingers.
    let longest = 0
    const { positions, details, indices } = body
    for (let k = 0; k < indices.length; k += 3)
      for (let side = 0; side < 3; side++) {
        const [a, b] = [indices[k + side], indices[k + ((side + 1) % 3)]]
        const y = (positions[a * 3 + 1] + positions[b * 3 + 1]) / 2
        if (details[a * 4 + 3] < 0.9 || details[b * 4 + 3] < 0.9 || positions[a * 3] > 0 || Math.abs(y - target) > 4) continue
        if (positions[a * 3 + 2] > 0 || positions[b * 3 + 2] > 0) continue
        longest = Math.max(longest, Math.hypot(positions[a * 3] - positions[b * 3], positions[a * 3 + 1] - positions[b * 3 + 1], positions[a * 3 + 2] - positions[b * 3 + 2]))
      }
    assert.ok(longest < 0.8, model + ': arista de ' + longest.toFixed(2) + ' cm en el pliegue')
  }
})

// Sculpting anything narrower than the triangles that carry it leaves lumps. On a clean trunk the
// surface turns gently from each face to the next.
for (const model of ['woman', 'man'] as const) {
  test(model + ' | tronco continuo y brazos separados del cuerpo', async () => {
    const file = await readFile(new URL('../public/' + model + '.bin', import.meta.url))
    const mesh = parse_body(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer)
    const { positions, details, indices } = mesh
    const height = models[model].values[0]
    const on_trunk = (i: number) =>
      details[i * 4] === 0 &&
      details[i * 4 + 3] < 0.05 &&
      positions[i * 3 + 1] > height * 0.64 &&
      positions[i * 3 + 1] < height * 0.82 &&
      Math.abs(positions[i * 3]) < height * 0.09
    const normal = (k: number) => {
      const [a, b, c] = [0, 1, 2].map((s) => positions.subarray(indices[k + s] * 3, indices[k + s] * 3 + 3))
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      const length = Math.hypot(...n) || 1
      return n.map((x) => x / length)
    }
    const faces = new Map<string, number>()
    const turns: number[] = []
    for (let k = 0; k < indices.length; k += 3)
      for (let side = 0; side < 3; side++) {
        const [i, j] = [indices[k + side], indices[k + ((side + 1) % 3)]]
        if (!on_trunk(i) || !on_trunk(j)) continue
        const key = Math.min(i, j) + '_' + Math.max(i, j)
        const other = faces.get(key)
        if (other === undefined) {
          faces.set(key, k)
          continue
        }
        const [p, q] = [normal(other), normal(k)]
        turns.push((Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])) * 180) / Math.PI)
      }
    turns.sort((a, b) => a - b)
    const bend = turns[Math.floor(turns.length * 0.99)]
    assert.ok(bend < 20, 'giro entre caras de ' + bend.toFixed(1) + ' grados')
    for (let y = height * 0.45; y < height * 0.74; y += 2) {
      const arm = section(mesh, y, true)
      if (!arm.length) continue
      const gap = Math.min(...section(mesh, y, false).map(([x]) => x)) - Math.max(...arm.map(([x]) => x))
      assert.ok(gap > 0.25, 'separación de ' + gap.toFixed(2) + ' cm a ' + y.toFixed(0) + ' cm de altura')
    }
  })
}
