import { test } from 'node:test'
import assert from 'node:assert/strict'
import { balance_after_drag, caliper_after_drag } from '../src/protocol.ts'

test('el equilibrio se centra desde ambos lados y limita la inclinación', () => {
  assert.equal(balance_after_drag(-32, 17), 0)
  assert.equal(balance_after_drag(32, -17), 0)
  assert.equal(balance_after_drag(-32, 0), -32)
  assert.equal(balance_after_drag(0, 70), 45)
  assert.equal(balance_after_drag(0, -70), -45)
})

test('el plicómetro requiere coincidencia en altura y posición lateral', () => {
  const aligned = { offset: 0, drop: 0 }
  assert.deepEqual(caliper_after_drag(10, -8, -10, 8, Math.PI), aligned)
  assert.notDeepEqual(caliper_after_drag(10, -8, 0, 8, Math.PI), aligned)
  assert.notDeepEqual(caliper_after_drag(10, -8, -10, 0, Math.PI), aligned)
  assert.deepEqual(caliper_after_drag(10, -8, -6, 8, Math.PI * 0.8), aligned)
  assert.deepEqual(caliper_after_drag(10, -8, -100, 100, Math.PI), { offset: -7, drop: 16 })
})
