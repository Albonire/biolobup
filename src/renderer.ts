import * as three from 'three'
import { vertex_shader, fragment_shader } from './ink'
import { caliper_mesh, scale_mesh, stadiometer, tape_mesh } from './instruments'
import { section, type mesh_data } from './mesh'
import { clamp } from './protocol'

export type view_state = {
  angle: number
  pitch: number
  phase: number
  progress: number
  position: number
  tension: number
  balance: number
  reading: number | null
  posture: boolean
  offset: number
  drop: number
  paused: boolean
}

export function create_view(
  canvas: HTMLCanvasElement,
  data: mesh_data,
  height: number,
  index: number,
  target: number,
) {
  const renderer = new three.WebGLRenderer({ canvas, alpha: true, antialias: true })
  const camera = new three.OrthographicCamera(-66, 66, 210, -16, 0.1, 600)
  camera.position.z = 300
  const scene = new three.Scene()
  const body = new three.Group()
  scene.add(body)
  const geometry = new three.BufferGeometry()
  geometry.setAttribute('position', new three.BufferAttribute(data.positions, 3))
  geometry.setAttribute('details', new three.BufferAttribute(data.details, 4))
  geometry.setAttribute('shade', new three.BufferAttribute(data.shade, 3))
  geometry.setIndex(new three.BufferAttribute(data.indices, 1))
  geometry.computeVertexNormals()
  const uniforms = {
    tilt: { value: 0 },
    breath: { value: 0 },
    pinch: { value: 0 },
    arm_height: { value: target },
    stature: { value: height },
    clock_time: { value: 0 },
    balance: { value: 0 },
    still: { value: 0 },
    stride: { value: index === 1 ? 0 : 1 },
    blink: { value: 0 },
  }
  const material = new three.ShaderMaterial({
    vertexShader: vertex_shader,
    fragmentShader: fragment_shader,
    uniforms,
    side: three.DoubleSide,
  })
  const person = new three.Mesh(geometry, material)
  body.add(person)
  const tape = index >= 3 ? tape_mesh(index) : null
  const caliper = index === 2 ? caliper_mesh() : null
  const meter = index === 0 ? stadiometer() : null
  const scale = index === 1 ? scale_mesh() : null
  const instrument = (tape ?? caliper ?? meter ?? scale)!.group
  if (meter || scale) scene.add(instrument)
  else body.add(instrument)
  const light = new three.DirectionalLight(0xffffff, 2.05)
  light.position.set(-1, 2, 4)
  scene.add(light, new three.HemisphereLight(0xffffff, 0x809fd4, 1.62))

  const ray = new three.Raycaster()
  const cursor = new three.Vector2()
  function pick(x: number, y: number) {
    const rect = canvas.getBoundingClientRect()
    const px = (x - rect.left) / rect.width
    const py = (y - rect.top) / rect.height
    const cm_y = camera.top - py * (camera.top - camera.bottom)
    const cm_x = px * 132 - 66
    if (index === 0 && state.posture) return 'chin'
    if (index === 1 && state.phase === 1 && cm_y > 0 && cm_y < height && Math.abs(cm_x) < 28)
      return 'balance'
    if (index === 0 && cm_y > height - 24 && cm_y < height && Math.abs(cm_x) < 13 && state.pitch !== 0)
      return 'chin'
    if (!instrument.visible) return ''
    if (
      (tape || (caliper && !state.phase)) &&
      Math.abs(cm_y - state.position) > 2 + (16 * 132) / rect.width
    )
      return ''
    if (meter && Math.abs(cm_y - state.position - 4) > 5 + (16 * 132) / rect.width) return ''
    function hit(dx: number, dy: number) {
      cursor.set(px * 2 - 1 + (2 * dx) / rect.width, 1 - 2 * py - (2 * dy) / rect.height)
      ray.setFromCamera(cursor, camera)
      const hits = ray.intersectObject(instrument)
      const first = hits.find(({ object }) => {
        for (let node: three.Object3D | null = object; node; node = node.parent)
          if (!node.visible) return false
        return true
      })
      if (!first) return ''
      if (tape || caliper) {
        ray.far = first.distance - 0.3
        const hidden = ray.intersectObject(person).length > 0
        ray.far = Infinity
        if (hidden) return ''
      }
      for (let node: three.Object3D | null = first.object; node; node = node.parent)
        if (node.userData.tool) return node.userData.tool as string
      return ''
    }
    const direct = hit(0, 0)
    if (direct) return direct
    for (const offset of [6, -6, 12, -12]) {
      const near = hit(0, offset) || hit(offset, 0)
      if (near) return near
    }
    return ''
  }

  let mark_z = 0
  let last_fit = ''
  let state: view_state
  let frame = 0
  let last = performance.now()
  let boarded = 0
  let elapsed = 0
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
  function tick(now: number, force = false) {
    frame = 0
    const awake = !reduce.matches && !state.paused
    const stepping = scale && state.phase > 0 && uniforms.stride.value < 1
    if (awake || stepping) frame = requestAnimationFrame(tick)
    // About 30 frames per second keeps breathing and blinking fluid without running the GPU flat out.
    if (!force && now - last < 32 && frame) return
    if (awake) elapsed += Math.max(0, Math.min(0.09, (now - last) / 1000))
    last = now
    uniforms.clock_time.value = elapsed
    const blink = elapsed % 10.8
    const distance = Math.min(Math.abs(blink - 2.83), Math.abs(blink - 6.3), Math.abs(blink - 10.05))
    uniforms.blink.value = awake ? Math.exp(-125 * distance * distance) : 0
    if (scale && state.phase > 0) uniforms.stride.value = awake ? clamp((now - boarded) / 1000, 0, 1) : 1
    renderer.render(scene, camera)
  }
  function draw(next: view_state) {
    const { angle, pitch, phase, position, tension, progress, balance, reading, posture, offset, drop } =
      next
    if (scale && phase === 1 && !state?.phase) boarded = performance.now()
    state = next
    uniforms.tilt.value = (pitch * Math.PI) / 180
    uniforms.still.value =
      posture ||
      index === 2 ||
      index === 5 ||
      (index === 1 && phase >= 2) ||
      (index === 0 && position === target)
        ? 0
        : tape
          ? 0.24
          : 1
    uniforms.balance.value = balance * 0.19 * (scale && phase === 1 ? 1 : 0)
    body.rotation.y = (angle * Math.PI) / 180
    const breath = index === 3 ? 0.81 * (1 - progress) : 0
    uniforms.breath.value = breath
    const fit_key = [position, tension, breath, reading].join('/')
    if (tape && last_fit !== fit_key) {
      tape.fit(data, position, tension, breath, reading)
      last_fit = fit_key
    }
    meter?.update(position, position === target, posture)
    scale?.update(reading, phase, balance)
    if (caliper) {
      uniforms.pinch.value = phase > 0 ? 1.5 : 0
      if (last_fit !== String(position)) {
        mark_z = Math.min(...section(data, position, true).map((p) => p[1]))
        last_fit = String(position)
      }
      const mm = reading ?? 42
      caliper.update(height > 170 ? -21.7 : -19.3, mark_z, position, phase, offset, drop, mm)
    }
    cancelAnimationFrame(frame)
    tick(performance.now(), true)
  }
  function resume() {
    if (state && !frame) tick(performance.now(), true)
  }
  reduce.addEventListener('change', resume)
  const viewport = canvas.closest('.viewport')!
  const subject = canvas.parentElement!
  function resize() {
    const area = viewport.getBoundingClientRect()
    const rig = subject.getBoundingClientRect()
    const cm = rig.height / 200
    if (cm <= 0) return
    camera.top = clamp(Math.ceil((rig.bottom - area.top) / cm) + 3, 1, 210)
    camera.bottom = clamp(Math.floor((rig.bottom - area.bottom) / cm) - 3, -16, camera.top - 1)
    camera.updateProjectionMatrix()
    const span = camera.top - camera.bottom
    canvas.style.top = 200 - camera.top + 'em'
    canvas.style.height = span + 'em'
    const w = Math.min(1280, Math.ceil(132 * cm * 1.52))
    const h = Math.round((w * span) / 132)
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false)
  }
  resize()
  return {
    draw,
    pick,
    resize,
    dispose() {
      cancelAnimationFrame(frame)
      reduce.removeEventListener('change', resume)
      scene.traverse((item) => {
        if (item instanceof three.Mesh) {
          item.geometry.dispose()
          item.material.dispose()
        }
      })
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
