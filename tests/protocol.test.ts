import { test } from 'node:test'
import assert from 'node:assert/strict'
import { check_position, geometry, models, place, steps, tension_label } from '../src/protocol.ts'

for (const model of ['woman', 'man'] as const) {
  test(model + ' | el tope no atraviesa la cabeza', () => {
    const height = models[model].values[0]
    assert.equal(place(model, 0, height - 10), height)
    assert.equal(place(model, 0, 205), 200)
    assert.ok(check_position(model, 0, 180, 0))
    assert.equal(check_position(model, 0, height, 0), '')
  })

  test(model + ' | el tríceps y el brazo comparten el punto de referencia', () => {
    const fold = geometry(model, 2)
    const arm = geometry(model, 5)
    assert.equal(fold.target, arm.target)
    assert.equal(place(model, 2, fold.target - 1), fold.target)
    assert.equal(place(model, 2, fold.target + 1), fold.target)
    assert.ok(check_position(model, 2, fold.start, 0))
  })

  test(model + ' | cada circunferencia requiere posición y tensión correctas', () => {
    for (let index = 3; index < steps.length; index++) {
      const {target, start} = geometry(model, index)
      assert.ok(check_position(model, index, start, 50))
      assert.ok(check_position(model, index, target, 41))
      assert.ok(check_position(model, index, target, 59))
      assert.equal(check_position(model, index, target, 50), '')
      assert.equal(tension_label(50), 'Correcta')
    }
  })
}
