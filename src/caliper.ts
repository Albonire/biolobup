import * as three from 'three'
import { RoundedBoxGeometry as rounded_box } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { blue, finish, green, navy, print, steel } from './instruments'
import { dial_range } from './protocol'

export { dial_range }

// A Holtain-style skinfold caliper. Local frame: the jaws meet at the origin, the arms run back
// along -z to the hinge and the handles, the jaws separate along x and the dial faces +y.
// Squeezing the handles opens the jaws; releasing them lets the spring close the jaws on the fold.

const hinge_z = -10.6
const pivot_x = -0.32

function bar(parent: three.Object3D, color: number, from: number[], to: number[], width: number, height: number) {
  const dx = to[0] - from[0]
  const dz = to[2] - from[2]
  const length = Math.hypot(dx, dz)
  const part = new three.Mesh(new rounded_box(width, height, length, 2, Math.min(width, height) * 0.45), finish(color))
  part.position.set((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2)
  part.rotation.y = Math.atan2(dx, dz)
  parent.add(part)
  return part
}

function polished(color: number) {
  return new three.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.55 })
}

// Dial face: 0 to 40 mm in one turn, a line every 0.2 mm, figures every 5 mm.
export function paint_dial(ctx: CanvasRenderingContext2D, size: number) {
  const r = size / 2
  ctx.save()
  ctx.translate(r, r)
  ctx.fillStyle = '#fbfdff'
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#1e3555'
  ctx.lineWidth = r * 0.025
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.97, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = '#1e3555'
  for (let i = 0; i < dial_range * 5; i++) {
    const major = i % 25 === 0
    const mid = i % 5 === 0
    ctx.save()
    ctx.rotate((i / (dial_range * 5)) * Math.PI * 2)
    const length = major ? 0.2 : mid ? 0.13 : 0.07
    const width = major ? 0.022 : mid ? 0.014 : 0.007
    ctx.fillRect(-r * width * 0.5, -r * 0.94, r * width, r * length)
    ctx.restore()
  }
  ctx.font = `600 ${Math.round(r * 0.15)}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let mm = 0; mm < dial_range; mm += 5) {
    const a = (mm / dial_range) * Math.PI * 2
    ctx.fillText(String(mm), Math.sin(a) * r * 0.6, -Math.cos(a) * r * 0.6)
  }
  ctx.font = `600 ${Math.round(r * 0.1)}px sans-serif`
  ctx.fillStyle = '#5a7398'
  ctx.fillText('mm', 0, r * 0.3)
  ctx.font = `700 ${Math.round(r * 0.075)}px sans-serif`
  ctx.fillText('SKINFOLD', 0, -r * 0.28)
  ctx.restore()
}

export function caliper_mesh() {
  const group = new three.Group()
  // Cosmetic pencil used to mark the midpoint: its point sits on the mark, the barrel leans back
  // towards the examiner. Local +y runs from the point to the end of the barrel.
  const pencil = new three.Group()
  pencil.userData.tool = 'mark'
  const barrel_color = 0x23324f
  for (const [r0, r1, from, to, color] of [
    [0.018, 0.075, 0, 0.32, 0x15161a],
    [0.075, 0.42, 0.32, 1.85, 0xe8d2b0],
    [0.42, 0.42, 1.85, 12.4, barrel_color],
    [0.43, 0.43, 12.4, 12.95, steel],
    [0.4, 0.33, 12.95, 13.6, 0x15161a],
  ] as const) {
    const part = new three.Mesh(new three.CylinderGeometry(r1, r0, to - from, 6), finish(color))
    part.position.y = (from + to) / 2
    pencil.add(part)
  }
  // Gold print along one face of the barrel.
  const stamp = new three.Mesh(new three.BoxGeometry(0.04, 4.2, 0.2), finish(0xc9a35a))
  stamp.position.set(0.37, 7.2, 0)
  pencil.add(stamp)
  const lean = new three.Vector3(-0.42, 0.52, -0.74).normalize()
  pencil.quaternion.setFromUnitVectors(new three.Vector3(0, 1, 0), lean)
  group.add(pencil)

  const tool = new three.Group()
  tool.userData.tool = 'caliper'
  group.add(tool)
  const body = new three.Group()
  tool.add(body)
  const metal = polished(steel)
  // Fixed arm, jaw and handle on the +x side.
  bar(body, steel, [0.52, 0, -0.55], [0.62, 0, hinge_z + 0.8], 0.42, 0.78).material = metal
  const fixed_pad = new three.Mesh(new rounded_box(0.34, 1.05, 0.95, 2, 0.12), metal)
  fixed_pad.position.set(0.17, 0, -0.1)
  body.add(fixed_pad)
  bar(body, navy, [0.9, -0.1, hinge_z - 1.2], [2.35, -0.25, hinge_z - 9.2], 1.05, 1.3)
  // Grip ribs on the fixed handle.
  for (let i = 0; i < 6; i++) {
    const t = 0.18 + i * 0.12
    bar(body, steel, [0.9 + 1.45 * t + 0.48, 0.42, hinge_z - 1.2 - 8 * t], [0.9 + 1.45 * t + 0.5, 0.42, hinge_z - 1.6 - 8 * t], 0.08, 0.1)
  }
  // Hinge housing with the dial on top.
  const housing = new three.Mesh(new three.CylinderGeometry(2.45, 2.55, 1.25, 64), finish(navy))
  housing.position.set(0, 0.1, hinge_z)
  body.add(housing)
  const bezel = new three.Mesh(new three.TorusGeometry(2.36, 0.16, 12, 64), metal)
  bezel.rotation.x = Math.PI / 2
  bezel.position.set(0, 0.76, hinge_z)
  body.add(bezel)
  const face = print(512, 512, (ctx) => paint_dial(ctx, 512))
  const dial = new three.Mesh(new three.CircleGeometry(2.25, 64), face.material)
  // Zero at the far side of the dial, so it reads upright from behind the handles.
  dial.rotation.set(-Math.PI / 2, 0, Math.PI)
  dial.position.set(0, 0.75, hinge_z)
  body.add(dial)
  const needle = new three.Group()
  needle.position.set(0, 0.8, hinge_z)
  body.add(needle)
  const pointer = new three.Mesh(new three.BoxGeometry(0.07, 0.03, 2.05), finish(0xb8322a))
  pointer.position.z = 0.78
  needle.add(pointer)
  const tail = new three.Mesh(new three.BoxGeometry(0.12, 0.03, 0.5), finish(0xb8322a))
  tail.position.z = -0.3
  needle.add(tail)
  const cap = new three.Mesh(new three.CylinderGeometry(0.17, 0.17, 0.1, 24), metal)
  cap.position.set(0, 0.84, hinge_z)
  body.add(cap)
  const glass = new three.Mesh(
    new three.CircleGeometry(2.25, 64),
    new three.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.3 }),
  )
  glass.rotation.x = -Math.PI / 2
  glass.position.set(0, 0.9, hinge_z)
  body.add(glass)

  // Moving arm, jaw and lever on the -x side: one rigid piece turning about the pivot.
  const lever = new three.Group()
  lever.position.set(pivot_x, 0, hinge_z)
  body.add(lever)
  const local = (p: number[]) => [p[0] - pivot_x, p[1], p[2] - hinge_z]
  bar(lever, steel, local([-0.52, 0, -0.55]), local([-0.62, 0, hinge_z + 0.8]), 0.42, 0.78).material = metal
  const moving_pad = new three.Mesh(new rounded_box(0.34, 1.05, 0.95, 2, 0.12), metal)
  const pad_at = local([-0.17, 0, -0.1])
  moving_pad.position.set(pad_at[0], pad_at[1], pad_at[2])
  lever.add(moving_pad)
  bar(lever, blue, local([-0.9, -0.1, hinge_z - 1.2]), local([-2.75, -0.25, hinge_z - 8.8]), 1.05, 1.3)
  // Spring between the handles keeps the jaw pressure constant.
  const coil: three.Vector3[] = []
  for (let i = 0; i <= 160; i++) {
    const t = i / 160
    const a = t * Math.PI * 2 * 9
    coil.push(new three.Vector3(-1.35 + 2.4 * t, 0.42 * Math.sin(a) - 0.1, hinge_z - 3.4 + 0.42 * Math.cos(a)))
  }
  const spring_geometry = new three.TubeGeometry(new three.CatmullRomCurve3(coil), 320, 0.06, 6)
  const spring = new three.Mesh(spring_geometry, metal)
  body.add(spring)
  const rest_spring = spring_geometry.getAttribute('position').array.slice() as Float32Array

  // Squeezing the handles stores the jaw opening: the body slides so the jaws stay centred on the fold.
  let last = -1
  let gap = 0
  // Yaw of the caliper: it comes in from behind and slightly from the side, as a right hand holds it.
  tool.rotation.y = 0.3
  // Handles dropped below the jaws: the jaws still close across the fold, and the dial tilts up towards
  // the examiner's eyes.
  tool.rotation.x = -0.42
  function update(
    x: number,
    y: number,
    z: number,
    phase: number,
    offset: number,
    drop: number,
    mm: number,
    reveal: number,
  ) {
    tool.visible = phase >= 2 && reveal > 0.01
    const away = 1 - reveal
    const reach = Math.hypot(offset, drop)
    tool.position.set(x - offset - 6 * away, y + drop - 5 * away, z - 0.35 * reach - 9 * away)
    housing.material.color.setHex(phase >= 4 ? green : navy)
    if (mm === last) return
    last = mm
    // Opening the jaws by `gap` turns the lever by `gap / arm length`.
    gap = mm / 10
    body.position.x = gap / 2
    const angle = Math.atan2(gap, -hinge_z - 0.1)
    lever.rotation.y = -angle
    needle.rotation.y = -(mm / dial_range) * Math.PI * 2
    // Compress the spring as the handles close.
    const squeeze = Math.min(1, gap / 4.5)
    const positions = spring_geometry.getAttribute('position')
    for (let i = 0; i < positions.count; i++) {
      const sx = rest_spring[i * 3]
      positions.setX(i, 1.05 + (sx - 1.05) * (1 - 0.45 * squeeze))
    }
    positions.needsUpdate = true
  }
  // The pencil follows the drawing of the cross: `stroke` runs 0 to 1, across then down.
  function mark(x: number, y: number, z: number, visible: boolean, stroke: number) {
    pencil.visible = visible
    const across = Math.min(1, stroke * 2)
    const down = Math.max(0, stroke * 2 - 1)
    const dx = stroke <= 0 ? 0 : stroke < 0.5 ? -0.9 + 1.8 * across : 0
    const dy = stroke < 0.5 ? 0 : 0.9 - 1.8 * down
    const lift = stroke > 0 && stroke < 1 ? 0 : 0.25
    pencil.position.set(x + dx, y + dy, z - lift)
  }
  // `frame` carries the fixed handle, for the hand that holds the caliper.
  return { group, tool, update, mark, frame: body }
}
