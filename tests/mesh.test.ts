import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { section, fetch_body, circumference } from '../src/mesh.ts'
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
