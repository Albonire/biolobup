import * as three from 'three'
import { RoundedBoxGeometry as rounded_box } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { section, type mesh_data } from './mesh'
import { format } from './protocol'

const steel = 0xd0e2f9
const navy = 0x28466b
const blue = 0x2862cc
const green = 0x138268
const paper = 0xf3faff

function finish(color: number) {
  return new three.MeshStandardMaterial({ color, roughness: 0.48, metalness: 0.12 })
}
function box(parent: three.Group, color: number, size: number[], at: number[], radius = 0.25) {
  const part = new three.Mesh(new rounded_box(size[0], size[1], size[2], 2, radius), finish(color))
  part.position.fromArray(at)
  parent.add(part)
  return part
}
function disc(parent: three.Group, color: number, r: number, depth: number, at: number[]) {
  const part = new three.Mesh(new three.CylinderGeometry(r, r, depth, 64), finish(color))
  part.position.fromArray(at)
  part.rotation.x = Math.PI / 2
  parent.add(part)
  return part
}
function print(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  paint(ctx)
  const map = new three.CanvasTexture(canvas)
  map.colorSpace = three.SRGBColorSpace
  map.anisotropy = 4
  const material = new three.MeshBasicMaterial({ map, side: three.DoubleSide, transparent: true })
  material.addEventListener('dispose', () => map.dispose())
  return { material, ctx, map }
}
function label(parent: three.Group, material: three.Material, w: number, h: number, at: number[]) {
  const mesh = new three.Mesh(new three.PlaneGeometry(w, h), material)
  mesh.position.fromArray(at)
  parent.add(mesh)
  return mesh
}

export function stadiometer() {
  const group = new three.Group()
  const rail = new three.Group()
  rail.position.set(-32, 0, -2)
  group.add(rail)
  box(rail, steel, [7.5, 201, 4], [0, 100, 0], 0.58)
  box(rail, navy, [0.48, 200, 0.6], [3.2, 100, 2])
  box(rail, navy, [8.2, 1.35, 4.6], [0, 200, 0])
  box(rail, navy, [10, 2.6, 9], [0, 1, 0], 0.65)
  const marks = print(320, 4120, (ctx) => {
    ctx.fillStyle = '#375478'
    ctx.textAlign = 'right'
    ctx.font = 'bold 79px sans-serif'
    for (let i = 1; i <= 200; i++) {
      const w = i % 10 === 0 ? 130 : i % 5 === 0 ? 87 : 44
      ctx.fillRect(312 - w, 4060 - i * 20, w, i % 5 === 0 ? 9 : 5)
      if (i % 10 === 0) ctx.fillText(String(i), 158, 4060 - i * 20 + 29)
    }
  })
  label(rail, marks.material, 16, 206, [-5.2, 100, 2.1])
  const carriage = new three.Group()
  carriage.userData.tool = 'height'
  group.add(carriage)
  box(carriage, navy, [46, 1.25, 11], [-10, 0.64, 1])
  const plate = box(carriage, blue, [44, 2.6, 10], [-10, 2.13, 1], 0.55)
  box(carriage, steel, [37, 0.32, 0.25], [-10, 2.65, 6.02])
  const grip = box(carriage, blue, [11, 9, 11], [-32, 4.5, -1], 1.1)
  box(carriage, navy, [8, 6, 1.2], [-32, 4.6, 4.6], 0.55)
  for (let i = -2; i <= 2; i++) box(carriage, steel, [0.48, 3.6, 0.6], [-32 + i * 1.2, 4.6, 5.24])
  box(carriage, blue, [5.7, 4, 11], [10, 2, 1], 0.78)
  return {
    group,
    update(position: number, aligned: boolean, posture: boolean) {
      group.visible = !posture
      carriage.position.y = position
      plate.material.color.setHex(aligned ? green : blue)
      grip.material.color.copy(plate.material.color)
    },
  }
}

export function scale_mesh() {
  const group = new three.Group()
  group.userData.tool = 'scale'
  const base = new three.Group()
  base.rotation.x = 0.18
  base.position.y = -2.7
  group.add(base)
  box(base, navy, [47, 4, 40], [0, -0.6, 0], 1.7)
  box(base, steel, [47.5, 2.6, 40], [0, 1.12, 0], 1.15)
  for (const side of [-1, 1]) {
    box(base, 0x708cb2, [16, 0.6, 30], [side * 10, 2.4, 1], 0.25)
    for (let i = -4; i <= 4; i++) box(base, steel, [13, 0.1, 0.28], [side * 10, 2.75, 1 + 3 * i])
  }
  box(base, blue, [0.6, 0.2, 34], [0, 2.5, 0])
  box(group, navy, [3.5, 24, 3], [22, 11, -8])
  box(group, steel, [1, 24, 0.5], [22, 11, -6.5])
  box(group, steel, [30, 15, 5], [33, 25, -6], 1.5)
  box(group, navy, [28, 13, 2], [33, 25, -3.7], 1)
  const screen = print(512, 180, () => {})
  label(group, screen.material, 24, 8.45, [33, 25, -2.6])
  const key = box(group, blue, [24, 9, 4], [34, 13, -6], 1)
  const zero = print(384, 122, (ctx) => {
    ctx.fillStyle = 'white'
    ctx.font = 'bold 88px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('CERO', 192, 94)
  })
  const text = label(group, zero.material, 20, 6.35, [34, 13, -3.92])
  let previous = ''
  function update(reading: number | null, phase: number, balance: number) {
    const value = reading === null ? '--,-' : format(reading)
    if (previous === value + phase + ':' + balance) return
    previous = value + phase + ':' + balance
    key.visible = text.visible = phase === 0
    const ctx = screen.ctx
    ctx.clearRect(0, 0, 512, 180)
    ctx.fillStyle = phase === 3 ? '#a2f6dc' : '#f2fcff'
    ctx.font = 'bold 118px monospace'
    ctx.textAlign = 'right'
    ctx.fillText(value, 365, 125)
    ctx.font = 'bold 62px sans-serif'
    ctx.fillText('kg', 470, 119)
    if (phase === 1) {
      ctx.fillStyle = '#7699c4'
      ctx.fillRect(46, 151, 420, 10)
      ctx.fillStyle = '#90e3c9'
      ctx.fillRect(224, 144, 64, 24)
      ctx.fillStyle = 'white'
      ctx.fillRect(246 + balance * 4.5, 139, 20, 36)
    }
    screen.map.needsUpdate = true
  }
  return { group, update }
}

export function tape_mesh(index: number) {
  const group = new three.Group()
  group.userData.tool = 'tape'
  const geometry = new three.BufferGeometry()
  const { material, map } = print(4096, 128, (ctx) => {
    ctx.fillStyle = '#f6fbff'
    ctx.fillRect(0, 0, 4096, 128)
    ctx.fillStyle = '#193c6b'
    ctx.fillRect(0, 0, 4096, 5)
    ctx.fillRect(0, 122, 4096, 6)
    ctx.font = 'bold 53px sans-serif'
    ctx.textAlign = 'center'
    for (let i = 0; i < 1280; i++) {
      ctx.fillRect(i * 3.2, 0, i % 10 === 0 ? 3 : 1, i % 10 === 0 ? 51 : i % 5 === 0 ? 33 : 18)
      if (i % 50 === 0) ctx.fillText(String(i / 10), i * 3.2, 108)
    }
  })
  material.transparent = false
  map.wrapS = three.RepeatWrapping
  const mesh = new three.Mesh(geometry, material)
  group.add(mesh)
  const grip = new three.Group()
  group.add(grip)
  const latch = box(grip, blue, [4.5, 3.5, 1.4], [0, 0, 0.55], 0.45)
  for (let i = -1; i <= 1; i++) box(grip, paper, [0.22, 1.8, 0.18], [i * 0.74, 0, 1.26])
  // Room for a closed ribbon of `capacity` segments: one extra vertex pair closes the loop.
  const capacity = 511
  const vertices = new three.BufferAttribute(new Float32Array((capacity + 1) * 6), 3)
  const uv = new three.BufferAttribute(new Float32Array((capacity + 1) * 4), 2)
  const triangles = []
  for (let i = 0; i < capacity * 2; i += 2) triangles.push(i, i + 1, i + 2, i + 2, i + 1, i + 3)
  geometry.setAttribute('position', vertices)
  geometry.setAttribute('uv', uv)
  geometry.setIndex(triangles)
  const arm = index === 5
  function fit(data: mesh_data, height: number, tension: number, breath: number, reading: number | null) {
    const hull = section(data, height, arm)
    const every = Math.ceil(hull.length / capacity)
    const points = every > 1 ? hull.filter((_, i) => i % every === 0) : hull
    if (points.length < 3) {
      geometry.setDrawRange(0, 0)
      return
    }
    const cx = arm ? points.reduce((sum, p) => sum + p[0], 0) / points.length : 0
    const cz = points.reduce((sum, p) => sum + p[1], 0) / points.length
    const looseness =
      (arm ? 0.32 : 0.42) + Math.max(0, 42 - tension) * 0.048 - Math.max(0, tension - 58) * 0.004
    latch.material.color.setHex(tension < 42 ? blue : tension > 58 ? 0xa94731 : green)
    const angle = (index === 3 ? -0.25 : index === 4 ? 0.48 : 0.66) + Math.PI * (index === 3 ? 0 : 1)
    const score = ([x, z]: number[]) => x * Math.sin(angle) + z * Math.cos(angle)
    const start = points.reduce((best, p, i) => (score(p) > score(points[best]) ? i : best), 0)
    let distance = 0
    for (let i = 0; i <= points.length; i++) {
      const [x, z] = points[(start + i) % points.length]
      const scale = 1 + looseness / Math.hypot(x - cx, z - cz)
      const px = cx + (x - cx) * scale
      const pz = cz + (z - cz) * scale + breath * Math.min(1, Math.max(0, (z - 1) / 8))
      if (i === 0) {
        grip.position.set(px, height, pz)
        grip.rotation.y = angle
      } else {
        const prev = (i - 1) * 2
        distance += Math.hypot(px - vertices.getX(prev), pz - vertices.getZ(prev))
      }
      for (let j = 0; j < 2; j++) {
        vertices.setXYZ(i * 2 + j, px, height + (j - 0.5) * 2.32, pz)
        uv.setXY(i * 2 + j, -distance / 128, j)
      }
    }
    for (let i = 0; i < 2 * (points.length + 1); i++) {
      uv.setX(i, ((uv.getX(i) + distance / 128) * (reading ?? distance)) / distance)
    }
    geometry.setDrawRange(0, points.length * 6)
    geometry.boundingSphere = new three.Sphere(new three.Vector3(cx, height, cz), arm ? 9 : 26)
    vertices.needsUpdate = uv.needsUpdate = true
  }
  return { group, fit }
}

export function caliper_mesh() {
  const group = new three.Group()
  const pin = new three.Group()
  pin.userData.tool = 'mark'
  disc(pin, blue, 1.72, 0.64, [0, 0, 0])
  disc(pin, paper, 1.2, 0.3, [0, 0, 0.4])
  disc(pin, blue, 0.62, 0.36, [0, 0, 0.52])
  pin.rotation.y = Math.PI
  group.add(pin)
  const fold = box(group, blue, [0.31, 4, 0.33], [0, 0, 0])
  const tool = new three.Group()
  tool.userData.tool = 'caliper'
  tool.rotation.y = Math.PI
  group.add(tool)
  const jaws = [-1, 1].map((side) => {
    const jaw = new three.Group()
    tool.add(jaw)
    box(jaw, steel, [1.2, 2, 5], [0, 0, 2.3])
    box(jaw, navy, [1.45, 2.1, 1], [0, 0, 0.15])
    box(jaw, steel, [1.18, 4, 1.4], [0, 1.55, 4.3])
    return { side, jaw }
  })
  box(tool, navy, [14.4, 1.25, 1.7], [4.5, 3, 4.3]).rotation.z = -0.09
  box(tool, steel, [10.3, 1.3, 1.5], [6.55, -0.55, 4.3]).rotation.z = -0.08
  box(tool, steel, [9, 1.6, 2], [16, 2.26, 4.45], 0.67).rotation.z = 0.22
  const handle = box(tool, blue, [10, 2.2, 2.3], [17, -3.5, 4.43], 0.89)
  const rim = disc(tool, navy, 4.6, 2.5, [11, 1, 5.55])
  disc(tool, steel, 4.18, 0.7, [11, 1, 6.7])
  const dial = print(512, 512, (ctx) => {
    ctx.translate(256, 256)
    ctx.fillStyle = '#fafcff'
    ctx.beginPath()
    ctx.arc(0, 0, 255, 0, 2 * Math.PI)
    ctx.fill()
    ctx.fillStyle = '#1e3555'
    ctx.font = 'bold 43px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('mm', 0, 98)
    for (let i = 0; i <= 50; i++) {
      const angle = (i / 50 - 0.5) * Math.PI * 1.6
      ctx.save()
      ctx.rotate(angle)
      ctx.fillRect(-3, -245, i % 5 ? 4 : 8, i % 5 ? 23 : 42)
      if (i % 5 === 0) {
        ctx.translate(0, -166)
        ctx.rotate(-angle)
        ctx.fillText(String(i), 0, 14)
      }
      ctx.restore()
    }
  })
  label(tool, dial.material, 7.9, 7.9, [11, 1, 7.1])
  const pointer = new three.Group()
  pointer.position.set(11, 1, 7.22)
  tool.add(pointer)
  box(pointer, blue, [0.27, 3.9, 0.14], [0, 1.24, 0])
  disc(tool, navy, 0.48, 0.38, [11, 1, 7.31])
  function update(
    arm_x: number,
    z: number,
    y: number,
    phase: number,
    offset: number,
    drop: number,
    mm: number,
  ) {
    pin.position.set(arm_x, y, z - 0.85)
    fold.position.set(arm_x, y + 1, z - 1.77)
    fold.visible = phase === 1
    pin.visible = !phase
    tool.visible = phase > 0
    tool.position.set(arm_x - offset, y + drop, z - 1.1 - 0.35 * Math.hypot(offset, drop))
    rim.material.color.setHex(phase === 3 ? green : navy)
    handle.rotation.z = -0.1 - mm * 0.009
    handle.position.y = -2.5 - mm * 0.047
    pointer.rotation.z = (0.5 - mm / 50) * Math.PI * 1.6
    for (const { side, jaw } of jaws) jaw.position.x = side * (mm / 20 + 0.72)
  }
  return { group, update }
}
