import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  balance_after_drag,
  caliper_after_drag,
  caliper_aligned,
  caliper_approach,
  caliper_nudge,
  caliper_needle,
  caliper_open,
  caliper_start,
  center_balance,
  grip_start,
  grip_target,
  place_grip,
} from '../src/protocol.ts'

test('el equilibrio se centra desde ambos lados y limita la inclinación', () => {
  assert.equal(balance_after_drag(-32, 17), 0)
  assert.equal(balance_after_drag(32, -17), 0)
  assert.equal(balance_after_drag(-32, 0), -32)
  assert.equal(balance_after_drag(0, 70), 45)
  assert.equal(balance_after_drag(0, -70), -45)
})

test('el deslizador de equilibrio usa la misma tolerancia que el arrastre', () => {
  for (const value of [-8, -2, 0, 3, 8]) assert.equal(center_balance(value), 0)
  assert.equal(center_balance(-9), -9)
  assert.equal(center_balance(9), 9)
  assert.equal(center_balance(60), 45)
})

test('el plicómetro requiere coincidencia en altura y posición lateral', () => {
  const aligned = { offset: 0, drop: 0 }
  assert.deepEqual(caliper_after_drag(10, -8, -10, 8, Math.PI), aligned)
  assert.notDeepEqual(caliper_after_drag(10, -8, 0, 8, Math.PI), aligned)
  assert.notDeepEqual(caliper_after_drag(10, -8, -10, 0, Math.PI), aligned)
  assert.deepEqual(caliper_after_drag(10, -8, -6, 8, Math.PI * 0.8), aligned)
  assert.deepEqual(caliper_after_drag(10, -8, -100, 100, Math.PI), { offset: -7, drop: 16 })
})

test('el plicómetro empieza fuera de la marca', () => {
  assert.equal(caliper_aligned(caliper_start), false)
})

test('«Acercar» alinea el plicómetro en pocos pasos sin pasarse', () => {
  let dock = caliper_start
  let presses = 0
  let gap = Math.hypot(dock.offset, dock.drop)
  while (!caliper_aligned(dock)) {
    dock = caliper_approach(dock)
    const next = Math.hypot(dock.offset, dock.drop)
    assert.ok(next < gap, 'cada paso acerca el plicómetro')
    gap = next
    presses++
    assert.ok(presses < 6)
  }
  assert.ok(presses >= 2, 'no se alinea con un solo toque')
})

test('las flechas mueven el plicómetro en los ejes de la vista', () => {
  assert.deepEqual(caliper_nudge({ offset: 6, drop: 0 }, -2, 0), { offset: 4, drop: 0 })
  assert.deepEqual(caliper_nudge({ offset: 0, drop: -6 }, 0, 2), { offset: 0, drop: -4 })
  assert.deepEqual(caliper_nudge({ offset: 2, drop: -1 }, -2, 1), { offset: 0, drop: 0 })
})

test('el pellizco se ajusta a 2 cm por encima de la marca', () => {
  assert.equal(place_grip(2.4), grip_target)
  assert.equal(place_grip(1.5), grip_target)
  assert.equal(place_grip(3.3), 3.3)
  assert.equal(place_grip(-4), 0.5)
  assert.equal(place_grip(20), 9)
  assert.notEqual(grip_start, grip_target)
  // Los botones bajan de 1 en 1 cm y llegan a la línea de 2 cm.
  let grip = grip_start
  let presses = 0
  while (grip !== grip_target && presses < 10) {
    grip = place_grip(grip - 1)
    presses++
  }
  assert.equal(grip, grip_target)
  assert.ok(presses <= 5)
})

test('la aguja cierra rápido, se asienta y termina en el valor', () => {
  for (const value of [12.4, 18.6]) {
    assert.equal(caliper_needle(value, caliper_open, 0), caliper_open)
    assert.equal(caliper_needle(value, caliper_open, 1), value)
    // A los 0,3 s ya abraza el pliegue, un poco por encima del valor final.
    const early = caliper_needle(value, caliper_open, 0.1)
    assert.ok(early > value && early < value + 2)
    let last = Infinity
    for (let t = 0; t <= 1; t += 0.05) {
      const reading = caliper_needle(value, caliper_open, t)
      assert.ok(reading <= last + 1e-9, 'la lectura nunca sube')
      last = reading
    }
  }
})
