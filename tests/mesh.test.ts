import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { section, fetch_body, circumference, parse_body, mesh_magic } from '../src/mesh.ts'
import { geometry, models } from '../src/protocol.ts'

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
