import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  check_position,
  current_substep,
  geometry,
  inhale_rise,
  models,
  place,
  ready_phase,
  steps,
  substeps,
  tension_label,
  wait_phases,
} from '../src/protocol.ts'

for (const model of ['woman', 'man'] as const) {
  test(model + ' | el tope no atraviesa la cabeza', () => {
    const height = models[model].values[0]
    const { target } = geometry(model, 0)
    assert.equal(place(model, 0, height - 10), target)
    assert.equal(place(model, 0, 205), 200)
    assert.ok(check_position(model, 0, 180, 0))
    assert.equal(check_position(model, 0, target, 0), '')
  })

  test(model + ' | la inspiración profunda lleva el tope a la estatura registrada', () => {
    const height = models[model].values[0]
    const { target } = geometry(model, 0)
    assert.ok(Math.abs(target + inhale_rise - height) < 1e-9)
  })

  test(model + ' | los subpasos avanzan con el procedimiento', () => {
    const base = { phase: 0, tension: 15, pitch: 0, posture: false, boarding: false }
    const at = (index: number) => geometry(model, index).target
    // Estatura: Frankfurt, tope, inspirar, leer.
    assert.equal(current_substep(model, 0, { ...base, position: 185, pitch: 9 }), 0)
    assert.equal(current_substep(model, 0, { ...base, position: 185 }), 1)
    assert.equal(current_substep(model, 0, { ...base, position: at(0) }), 2)
    assert.equal(current_substep(model, 0, { ...base, position: at(0), phase: 2 }), 3)
    // Cintura: palpar, rodear, tensar, espirar, leer.
    assert.equal(current_substep(model, 3, { ...base, position: at(3) }), 0)
    assert.equal(current_substep(model, 3, { ...base, position: at(3) + 5, phase: 2 }), 1)
    assert.equal(current_substep(model, 3, { ...base, position: at(3), phase: 2 }), 2)
    assert.equal(current_substep(model, 3, { ...base, position: at(3), phase: 2, tension: 50 }), 3)
    assert.equal(current_substep(model, 3, { ...base, position: at(3), phase: 4, tension: 50 }), 4)
    // Cadera: rodear, tensar, nivelar, leer.
    assert.equal(current_substep(model, 4, { ...base, position: at(4), tension: 50 }), 2)
    assert.equal(current_substep(model, 4, { ...base, position: at(4), tension: 50, phase: 2 }), 3)
    // Brazo: la marca del pliegue ya está hecha.
    assert.equal(current_substep(model, 5, { ...base, position: at(5) + 3 }), 1)
    // Cada medición termina en su lectura y sus esperas van antes de ella.
    steps.forEach((_, index) => {
      assert.equal(substeps[index].at(-1), 'Leer')
      for (const wait of wait_phases[index]) assert.ok(wait < ready_phase[index])
    })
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
