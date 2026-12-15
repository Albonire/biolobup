import * as three from 'three'
import { vertex_shader, fragment_shader } from './ink'
import { scale_mesh, stadiometer, tape_mesh } from './instruments'
import { caliper_mesh, dial_range } from './caliper'
import { aim, examiner_hand, grip_pose, hold_pose, open_shape, pinch_point, pinch_shape } from './examiner'
import { build_hand, mix_pose, type hand_mesh } from './hand'
import { section, type mesh_data } from './mesh'
import { caliper_open, clamp, flank_span, inhale_rise, models } from './protocol'
import { headboard_hand, key_finger, palpate_hand, tape_hands } from './assist'

// The examiner's hand is meshed once, off the main thread when the browser allows it.
let hand_job: Promise<hand_mesh> | null = null
function load_hand() {
  hand_job ??= new Promise<hand_mesh>((resolve) => {
    const fallback = () => resolve(build_hand())
    try {
      const worker = new Worker(new URL('./hand_worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<hand_mesh>) => {
        resolve(event.data)
        worker.terminate()
      }
      worker.onerror = () => {
        worker.terminate()
        fallback()
      }
    } catch {
      fallback()
    }
  })
  return hand_job
}

const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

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
  grip: number
  paused: boolean
}

// Centre of the eyeballs (material 1), from the bounding box of the right eye: |x|, y, z.
function eye_centre(data: mesh_data) {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < data.positions.length / 3; i++) {
    if (data.details[i * 4] !== 1 || data.positions[i * 3] <= 0) continue
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], data.positions[i * 3 + k])
      hi[k] = Math.max(hi[k], data.positions[i * 3 + k])
    }
  }
  return new three.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2)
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
    fold: { value: new three.Vector4() },
    jaw: { value: new three.Vector4() },
    mark: { value: new three.Vector4() },
    hand_shadow: { value: new three.Vector4() },
    hand_soft: { value: new three.Vector4() },
    tool_shadow: { value: new three.Vector4() },
    tool_soft: { value: new three.Vector4() },
    gaze: { value: new three.Vector4() },
    stretch: { value: 0 },
    flank: { value: new three.Vector4() },
    flank_show: { value: new three.Vector4() },
    eye_centre: { value: eye_centre(data) },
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

  // Examiner's hands for the other measurements, and the motions they go through.
  let board_hand: ReturnType<typeof headboard_hand> | null = null
  let finger: ReturnType<typeof key_finger> | null = null
  let holders: ReturnType<typeof tape_hands> | null = null
  let feeler: ReturnType<typeof palpate_hand> | null = null
  // The flank is felt from the front, just in front of the hanging arm: the touch points are where the
  // waist outline reaches furthest out and a little forward on the right side.
  const feel = new three.Vector3(-0.9, 0, 0.44)
  const side_point = (y: number) => {
    const hull = section(data, y, false)
    let best = hull[0] ?? [-13, 5]
    for (const p of hull) if (p[0] * feel.x + p[1] * feel.z > best[0] * feel.x + best[1] * feel.z) best = p
    return new three.Vector3(best[0], y, best[1])
  }
  // Touch points every half centimetre from below the crest to above the rib, worked out on demand.
  let flank_line: three.Vector3[] = []
  const flank_low = target - flank_span - 1
  function flank_at(y: number, out: three.Vector3) {
    if (!flank_line.length)
      flank_line = Array.from({ length: Math.round((2 * flank_span + 2) / 0.5) + 1 }, (_, i) => side_point(flank_low + i * 0.5))
    const f = clamp((y - flank_low) / 0.5, 0, flank_line.length - 1.001)
    const i = Math.floor(f)
    return out.lerpVectors(flank_line[i], flank_line[i + 1], f - i)
  }
  const tape_motion = { wrap: tape ? 0 : 1, shown: false }
  if (!caliper)
    load_hand().then((mesh) => {
      if (disposed) return
      const size = height > 170 ? 0.95 : 0.9
      if (meter) {
        board_hand = headboard_hand(mesh, size)
        meter.carriage.add(board_hand.group)
      }
      if (scale) {
        finger = key_finger(mesh, size, scale.key)
        scale.group.add(finger.rig.group)
      }
      if (tape) {
        holders = tape_hands(mesh, size)
        for (const rig of holders.hands) body.add(rig.group)
      }
      if (index === 3) {
        feeler = palpate_hand(mesh, size)
        body.add(feeler.rig.group)
        uniforms.flank.value.set(target + flank_span, target - flank_span, flank_at(target, new three.Vector3()).z, 0)
      }
      if (state) draw(state)
    })

  // Skinfold procedure: the examiner's left hand and the state of every animated part.
  const fold_mm = models[height > 170 ? 'man' : 'woman'].values[2]
  const arm_x = height > 170 ? -21.7 : -19.3
  let hand: ReturnType<typeof examiner_hand> | null = null
  let hand_pinch = new three.Vector3()
  let hand_open = new three.Vector3()
  const hand_point = new three.Vector3()
  const hand_scale = height > 170 ? 0.95 : 0.9
  // The left hand comes from above and behind the fold, palm down, so the thumb and index finger show in
  // profile from behind as they close across the fold, as in the reference drawing. The extended wrist
  // sends the forearm up and back towards the examiner, about 35 degrees above the horizontal: it clears
  // the back, and the orbiting camera never looks straight down the sleeve.
  const wrist: [number, number] = [-0.9, 0]
  const open_pose = grip_pose(open_shape, wrist)
  const closed_pose = grip_pose(pinch_shape, wrist)
  const forearm = new three.Vector3(0, 1, 0)
  const anchor = new three.Vector3()
  let disposed = false
  function orient(mesh: hand_mesh) {
    if (!hand) return
    const { point, contact, palm } = pinch_point(mesh, closed_pose)
    hand_pinch = point
    hand_open = pinch_point(mesh, open_pose).point
    // Thumb on the medial side of the fold, index finger on the lateral side. The pads meet along the
    // hand, so the line between them sets where the wrist goes: turned 60 degrees towards the examiner,
    // it keeps the wrist behind the shoulder blade instead of inside the trunk.
    const across = new three.Vector3(0.5, 0.15, -0.866)
    const down = new three.Vector3(0, -1, 0.3)
    hand.group.quaternion.copy(aim(contact, across, palm, down))
    forearm.set(0, 1, 0).applyQuaternion(hand.group.quaternion)
    last_pose = -1
  }
  if (caliper)
    load_hand().then((mesh) => {
      if (disposed) return
      hand = examiner_hand(mesh)
      hand.group.scale.setScalar(hand_scale)
      hand.group.visible = false
      body.add(hand.group)
      orient(mesh)
      holder = examiner_hand(mesh, true)
      holder.group.scale.setScalar(hand_scale)
      // Picking tests a box round the hand rather than its thirty thousand triangles.
      holder.mesh.raycast = () => {}
      const grip_box = new three.Mesh(new three.BoxGeometry(7, 7, 11), new three.MeshBasicMaterial({ visible: false }))
      grip_box.position.set(0, -0.6, -17.4)
      caliper.frame.add(holder.group, grip_box)
      hold()
      if (state) draw(state)
    })
  // The right hand holds the caliper by its handles and comes with it: thumb towards the dial, fingers
  // wrapped round the handles, forearm back and out to the examiner's right.
  let holder: ReturnType<typeof examiner_hand> | null = null
  let held = -1
  function hold(squeeze = 0) {
    if (!holder) return
    const key = Math.round(squeeze * 20)
    if (key === held) return
    held = key
    const thumb = new three.Vector3(0, 0.25, 1)
    const arm = new three.Vector3(-0.7, -0.6, -0.4)
    const at = new three.Vector3(0.25, -0.4, -17.6)
    const centre = new three.Vector3(-1.5, -9.5, 2.2)
    holder.group.quaternion.copy(aim(new three.Vector3(-1, 0, 0), thumb, new three.Vector3(0, 1, 0), arm))
    holder.group.position.copy(centre).multiplyScalar(hand_scale).applyQuaternion(holder.group.quaternion).negate().add(at)
    holder.set_pose(hold_pose(squeeze))
  }
  // Soft shadows on the back of the arm. The light turns with the camera, so it is taken into the
  // body's frame; each end of a part is lifted off the skin (towards -z) by some height.
  const sun = new three.Vector3()
  const turn = new three.Quaternion()
  const ends = [new three.Vector3(), new three.Vector3()]
  function shadow(
    target: three.Vector4,
    soft: three.Vector4,
    skin: number,
    size: [number, number],
    dark: number,
  ) {
    turn.copy(body.quaternion).invert()
    sun.set(-0.62, 0.82, 0.57).normalize().applyQuaternion(turn)
    const lit = smooth(0.1, 0.45, -sun.z)
    const reach = 0.7 / Math.max(-sun.z, 0.35)
    const [a, b] = ends
    const ha = Math.max(0, skin - a.z)
    const hb = Math.max(0, skin - b.z)
    target.set(a.x - ha * sun.x * reach, a.y - ha * sun.y * reach, b.x - hb * sun.x * reach, b.y - hb * sun.y * reach)
    soft.set(size[0] + 0.35 * ha, size[1] + 0.35 * hb, dark * lit * Math.exp(-ha / 5), dark * lit * Math.exp(-hb / 5))
  }
  const motion = { stroke: 0, grasp: 0, reveal: 0, bite: 0, grip: 6.5 }
  const rates = { stroke: 1.15, grasp: 0.62, reveal: 1.6, bite: 3.5 }
  let last_pose = -1
  const posterior = (y: number) => {
    const hull = section(data, Math.round(y * 10) / 10, true)
    let best = hull[0] ?? [arm_x, 0]
    for (const p of hull) if (p[1] < best[1]) best = p
    return best
  }
  // How far the back stands out past the skin of the arm (z) where the hovering hand reaches across
  // it, from 1.5 to 9 cm towards the spine. On a broad back the scapula is behind the arm.
  const back_clear = (y: number, x: number, z: number) => {
    const back = section(data, Math.round(y * 2) / 2, false)
      .filter((p) => p[1] < 0)
      .sort((a, b) => a[0] - b[0])
    let clear = 0
    for (let i = 0; i + 1 < back.length; i++) {
      const [a, b] = [back[i], back[i + 1]]
      for (const at of [a[0], b[0], x + 1.5, x + 9]) {
        if (at < Math.max(a[0], x + 1.5) || at > Math.min(b[0], x + 9)) continue
        const back_z = a[1] + ((b[1] - a[1]) * (at - a[0])) / (b[0] - a[0] || 1)
        clear = Math.max(clear, z - back_z)
      }
    }
    return clear
  }
  function goals() {
    const phase = state.phase
    const grasp = phase >= 2 ? 1 : phase === 1 && motion.stroke >= 1 ? 0.45 : 0
    return {
      stroke: phase >= 1 ? 1 : 0,
      grasp,
      reveal: phase >= 2 && motion.grasp >= 1 ? 1 : 0,
      bite: phase >= 3 ? 1 : 0,
    }
  }
  // Moves every procedure part towards its goal; true while something is still moving.
  let motion_time = performance.now()
  function advance(now: number) {
    const dt = clamp((now - motion_time) / 1000, 0, 0.1)
    motion_time = now
    if (!state) return false
    if (!caliper) return assist(now, dt)
    const snap = reduce.matches
    const goal = goals()
    if (!state.phase) motion.stroke = 0
    let moving = false
    for (const key of ['stroke', 'grasp', 'reveal', 'bite'] as const) {
      const current = motion[key]
      if (current === goal[key]) continue
      const step = rates[key] * dt
      motion[key] = snap ? goal[key] : current + clamp(goal[key] - current, -step, step)
      if (Math.abs(motion[key] - goal[key]) < 1e-4) motion[key] = goal[key]
      moving ||= motion[key] !== goal[key]
    }
    // One step can unlock the next (the cross finishes, then the hand comes in): look again.
    const next = goals()
    moving ||= (['stroke', 'grasp', 'reveal', 'bite'] as const).some((key) => motion[key] !== next[key])
    const ease = snap ? 1 : 1 - Math.exp(-dt * 14)
    motion.grip += (state.grip - motion.grip) * ease
    if (Math.abs(motion.grip - state.grip) < 0.01) motion.grip = state.grip
    else moving = true
    pose_fold()
    return moving
  }
  function pose_fold() {
    if (!caliper) return
    const { position, phase, reading, offset, drop } = state
    const [mark_x, mark_z] = posterior(position)
    // Pencil cross, drawn across then down.
    uniforms.mark.value.set(mark_x, position, motion.stroke, 0)
    caliper.mark(mark_x, position, mark_z, phase === 0 || motion.stroke < 1, motion.stroke)
    // Thumb and index finger: approach (0 to 0.45), touch the skin (to 0.7), pinch and lift (to 1).
    const g = motion.grasp
    const grip_y = position + motion.grip
    const [grip_x, grip_z] = posterior(grip_y)
    const close = smooth(0.7, 1, g)
    const lift = (fold_mm > 15 ? 2.7 : 2.3) * close
    const width = 0.45 + 0.06 * fold_mm
    uniforms.fold.value.set(grip_x, grip_y, lift, width)
    if (hand) {
      hand.group.visible = g > 0.001
      const pose_key = Math.round(close * 200)
      if (pose_key !== last_pose) {
        hand.set_pose(mix_pose(open_pose, closed_pose, close))
        last_pose = pose_key
      }
      const approach = 1 - smooth(0, 0.45, g)
      const touch = smooth(0.45, 0.7, g)
      const hover = 1.6 + Math.max(0, Math.max(back_clear(grip_y, grip_x, grip_z), back_clear(grip_y + 3, grip_x, grip_z)) - 0.3)
      const depth = grip_z - hover * (1 - touch) + 0.25 * touch * (1 - close) - 0.55 * lift
      anchor.set(grip_x, grip_y, depth).addScaledVector(forearm, 30 * approach * approach)
      // The open hand straddles the grip point too, so its pads close evenly onto the fold.
      hand.group.position
        .copy(hand_point.lerpVectors(hand_open, hand_pinch, close))
        .multiplyScalar(hand_scale)
        .applyQuaternion(hand.group.quaternion)
        .negate()
        .add(anchor)
      // Fingertips at the grip, palm further up the forearm.
      ends[0].copy(anchor)
      ends[1].copy(anchor).addScaledVector(forearm, 8 * hand_scale)
      shadow(uniforms.hand_shadow.value, uniforms.hand_soft.value, grip_z, [1.4, 2.8], hand.group.visible ? 0.2 : 0)
    }
    // Jaws: open while the examiner squeezes the handles, then the spring closes them on the fold.
    hold(phase === 2 ? 1 : 0)
    const mm = reading ?? caliper_open
    const at_mark = lift * Math.exp(-(motion.grip * motion.grip) / 16)
    uniforms.jaw.value.set(position, mm / 10, motion.bite * smooth(0.6, 1, 1 - (mm - fold_mm) / 10), 0)
    caliper.update(
      mark_x,
      position,
      mark_z - 0.5 * at_mark,
      phase,
      phase === 2 ? offset : 0,
      phase === 2 ? drop : 0,
      Math.min(mm, dial_range + 5),
      smooth(0, 1, motion.reveal),
    )
    // Caliper: from just behind the jaw tips to the dial.
    body.updateMatrixWorld(true)
    body.worldToLocal(caliper.tool.localToWorld(ends[0].set(0, 0, -1)))
    body.worldToLocal(caliper.tool.localToWorld(ends[1].set(0, 0.5, -10.6)))
    shadow(uniforms.tool_shadow.value, uniforms.tool_soft.value, mark_z, [0.8, 2.6], caliper.tool.visible ? 0.18 : 0)
  }

  // Stadiometer, scale and tape: what the examiner's hands and the subject do between learner actions.
  // True while something is still moving.
  const touch = new three.Vector3()
  const lean = new three.Vector3(-0.55, 0.12, 0.83).normalize()
  // What the subject is watching, in the body's frame, or null to follow the pointer.
  let attention: three.Vector3 | null = null
  const watched = new three.Vector3()
  // The head piece glides down from the top of the rail when the step opens.
  const opened = performance.now()
  function assist(now: number, dt: number) {
    const snap = reduce.matches
    const { phase, progress } = state
    let moving = false
    if (meter) {
      // Breathing in deeply straightens the spine; the head piece rides up on the crown.
      const inhale = phase === 1 ? smooth(0, 0.8, progress) : phase === 2 ? 1 : 0
      uniforms.stretch.value = -inhale_rise * (1 - inhale)
      uniforms.breath.value = 0.75 * inhale
      const intro = snap ? 1 : smooth(0, 1, (now - opened) / 1100)
      meter.carriage.position.y = Math.max(state.position, height + uniforms.stretch.value) + 14 * (1 - intro) ** 2
      moving ||= intro < 1
      if (board_hand) board_hand.group.visible = !state.posture
    }
    if (scale) {
      // CERO is pressed before the person steps on.
      const press = phase === 0 ? 0 : phase === 1 ? clamp((now - boarded) / 750, 0, 1) : 1
      const depth = finger ? finger.update(press, elapsed) : 0
      scale.press(depth, phase > 0 && press > 0.45)
      moving ||= phase === 1 && press < 1
      body.updateMatrixWorld()
      attention = phase === 1 && press < 1 ? body.worldToLocal(watched.copy(scale.key)) : null
    }
    if (tape) {
      const shown = !(index === 3 && phase < 2)
      if (shown !== tape_motion.shown) {
        tape_motion.shown = shown
        tape_motion.wrap = 0
      }
      const goal = shown ? 1 : 0
      if (tape_motion.wrap !== goal) {
        tape_motion.wrap = snap ? goal : Math.min(1, tape_motion.wrap + dt / 1.1)
        moving = true
      }
      tape.group.visible = shown
      tape.reveal(smooth(0, 1, tape_motion.wrap))
      holders?.update(tape.crossing, tape.outward, shown ? smooth(0.5, 1, tape_motion.wrap) : 0, index === 5 ? 3.4 : 5.2)
      attention = shown && tape_motion.wrap < 1 ? watched.copy(tape.crossing) : null
    }
    if (index === 3) {
      // Fingers on the flank: the last rib, down to the iliac crest, back up to the midpoint, marking each.
      const p = phase === 1 ? progress : phase > 1 ? 1 : 0
      const rib = target + flank_span
      const crest = target - flank_span
      uniforms.flank_show.value.set(+(p > 0.3), +(p > 0.6), +(p > 0.82), 1)
      if (feeler) {
        if (phase !== 1) feeler.update(touch, lean, 99)
        else {
          const rub = (a: number, b: number) => 0.35 * Math.sin(((p - a) / (b - a)) * Math.PI * 3) * smooth(a, a + 0.03, p) * (1 - smooth(b - 0.03, b, p))
          const y =
            p < 0.34
              ? rib + rub(0.17, 0.34)
              : p < 0.5
                ? rib + (crest - rib) * smooth(0.34, 0.5, p)
                : p < 0.66
                  ? crest + rub(0.5, 0.66)
                  : crest + (target - crest) * smooth(0.66, 0.78, p)
          const lift =
            p < 0.17
              ? 24 * (1 - smooth(0, 0.17, p)) ** 2
              : p < 0.34 || (p > 0.5 && p < 0.66)
                ? -0.15
                : p < 0.5
                  ? 0.6 * Math.sin(((p - 0.34) / 0.16) * Math.PI)
                  : p < 0.78
                    ? 0.5 * Math.sin(((p - 0.66) / 0.12) * Math.PI)
                    : p < 0.88
                      ? -0.1
                      : 24 * smooth(0.88, 1, p) ** 2
          feeler.update(flank_at(y, touch), lean, lift)
          if (lift < 3) attention = watched.copy(touch)
        }
      }
    }
    return moving
  }

  const ray = new three.Raycaster()
  const cursor = new three.Vector2()
  const probe = new three.Vector3()
  function on_screen(point: three.Vector3, rect: DOMRect) {
    probe.copy(point).applyMatrix4(body.matrixWorld).project(camera)
    return [((probe.x + 1) / 2) * rect.width, ((1 - probe.y) / 2) * rect.height]
  }
  // Distance in centimetres from the pointer to the examiner's hand, from the pinch up the fingers.
  function hand_distance(x: number, y: number, rect: DOMRect) {
    if (!hand?.group.visible) return Infinity
    body.updateMatrixWorld()
    const [ax, ay] = on_screen(anchor, rect)
    const [bx, by] = on_screen(probe.copy(anchor).addScaledVector(forearm, 9), rect)
    const dx = bx - ax
    const dy = by - ay
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1)
    return (Math.hypot(x - ax - t * dx, y - ay - t * dy) * (camera.right - camera.left)) / rect.width
  }
  function pick(x: number, y: number) {
    const rect = canvas.getBoundingClientRect()
    const px = (x - rect.left) / rect.width
    const py = (y - rect.top) / rect.height
    const cm_y = camera.top - py * (camera.top - camera.bottom)
    const cm_x = camera.left + px * (camera.right - camera.left)
    const slack = (16 * (camera.right - camera.left)) / rect.width
    if (index === 0 && state.posture) return 'chin'
    if (index === 1 && state.phase === 1 && cm_y > 0 && cm_y < height && Math.abs(cm_x) < 28)
      return 'balance'
    if (index === 0 && cm_y > height - 24 && cm_y < height && Math.abs(cm_x) < 13 && state.pitch !== 0)
      return 'chin'
    if (caliper && state.phase === 1)
      return hand_distance(x - rect.left, y - rect.top, rect) < 3.4 ? 'hand' : ''
    if (!instrument.visible || (scale && state.phase > 0)) return ''
    if (
      (tape || (caliper && !state.phase)) &&
      Math.abs(cm_y - state.position) > 2 + slack
    )
      return ''
    if (meter && Math.abs(cm_y - state.position - 4) > 5 + slack) return ''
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

  let last_fit = ''
  let state: view_state
  let frame = 0
  let last = performance.now()
  let boarded = 0
  let elapsed = 0
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')

  // Gaze. The eyes follow the pointer anywhere on the page (a touch for a few seconds) with small
  // fixational saccades; with no pointer, or one they cannot see, they rest and glance about. The head
  // turns a little after them when the step lets the subject move, and a big jump comes with a blink.
  const eye = uniforms.eye_centre.value
  let pointer: { x: number; y: number; time: number; touch: boolean } | null = null
  const follow = (event: PointerEvent) => {
    pointer = { x: event.clientX, y: event.clientY, time: performance.now(), touch: event.pointerType === 'touch' }
  }
  const lose = () => (pointer = null)
  window.addEventListener('pointermove', follow, { passive: true })
  window.addEventListener('pointerdown', follow, { passive: true })
  document.documentElement.addEventListener('mouseleave', lose)
  const look = { yaw: 0, pitch: 0, head: 0, nod: 0, aim: 0, drift_yaw: 0, drift_pitch: 0, next_drift: 0, blink_at: -1e9 }
  const seen = new three.Vector3()
  function gaze(now: number, dt: number) {
    let yaw = 0
    let pitch = -0.04
    let sees = false
    // While the examiner works, the subject watches: the finger on the scale, the hand on the flank, the
    // tape going round. Told to look straight ahead for the stature, they hold their gaze level.
    const level = meter && (state.posture || state.phase > 0)
    if (attention && !level) {
      seen.copy(attention)
      seen.y -= eye.y
      seen.z -= eye.z
      yaw = Math.atan2(seen.x, seen.z)
      pitch = Math.atan2(seen.y, Math.hypot(seen.x, seen.z)) - uniforms.tilt.value
      sees = Math.abs(yaw) < 1.9
      if (!sees) yaw = pitch = 0
    } else if (level) {
      sees = true
    } else if (pointer && (!pointer.touch || now - pointer.time < 2500)) {
      const rect = canvas.getBoundingClientRect()
      const span = camera.right - camera.left
      const px = (pointer.x - rect.left) / rect.width
      const py = (pointer.y - rect.top) / rect.height
      // The viewer sits in front of the screen, about as far away as the view is wide.
      seen.set(camera.left + px * span, camera.top - py * (camera.top - camera.bottom), 0.9 * span + 40)
      body.updateMatrixWorld()
      body.worldToLocal(seen)
      seen.y -= eye.y
      seen.z -= eye.z
      const ahead = Math.atan2(seen.x, seen.z)
      if (Math.abs(ahead) < 1.9) {
        sees = true
        yaw = ahead
        pitch = Math.atan2(seen.y, Math.hypot(seen.x, seen.z)) - uniforms.tilt.value
      }
    }
    if (now > look.next_drift) {
      look.drift_yaw = (Math.random() - 0.5) * (sees ? 0.05 : 0.24)
      look.drift_pitch = (Math.random() - 0.5) * (sees ? 0.035 : 0.1)
      look.next_drift = now + 700 + Math.random() * 2300
    }
    yaw += look.drift_yaw
    pitch += look.drift_pitch
    // The neck takes up part of a wide glance; the eyes do the rest, so they lead and the head follows.
    const free = uniforms.still.value > 0 && !state.posture
    const neck = 1 - Math.exp(-dt * 2.4)
    look.head += ((free ? clamp(0.32 * yaw, -0.24, 0.24) : 0) - look.head) * neck
    look.nod += ((free ? clamp(0.3 * pitch, -0.1, 0.08) : 0) - look.nod) * neck
    const aim = clamp(yaw - look.head, -0.42, 0.42)
    if (Math.abs(aim - look.aim) > 0.3 && now - look.blink_at > 1800) look.blink_at = now
    look.aim = aim
    const quick = 1 - Math.exp(-dt * 22)
    look.yaw += (aim - look.yaw) * quick
    look.pitch += (clamp(pitch - look.nod, -0.34, 0.13) - look.pitch) * quick
    uniforms.gaze.value.set(look.yaw, look.pitch, look.head, look.nod)
  }
  function tick(now: number, force = false) {
    frame = 0
    const awake = !reduce.matches && !state.paused
    const stepping = scale && state.phase > 0 && uniforms.stride.value < 1
    const tweening = advance(now)
    if (awake || stepping || tweening) frame = requestAnimationFrame(tick)
    // About 30 frames per second keeps breathing and blinking fluid without running the GPU flat out.
    if (!force && now - last < 32 && frame && !tweening) return
    const dt = Math.max(0, Math.min(0.09, (now - last) / 1000))
    if (awake) elapsed += dt
    last = now
    uniforms.clock_time.value = elapsed
    if (awake) gaze(now, dt)
    const blink = elapsed % 10.8
    const distance = Math.min(Math.abs(blink - 2.83), Math.abs(blink - 6.3), Math.abs(blink - 10.05))
    const startled = (now - look.blink_at) / 1000 - 0.09
    uniforms.blink.value = awake ? Math.max(Math.exp(-125 * distance * distance), Math.exp(-125 * startled * startled)) : 0
    if (scale && state.phase > 0) uniforms.stride.value = awake ? clamp((now - boarded - 750) / 1000, 0, 1) : 1
    renderer.render(scene, camera)
  }
  function draw(next: view_state) {
    const { angle, pitch, phase, position, tension, progress, balance, reading, posture } = next
    if (scale && phase === 1 && !state?.phase) boarded = performance.now()
    if (!state) motion.grip = next.grip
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
    // Normal breathing until the expiration, which empties the belly under the tape.
    const breath = index === 3 ? 0.81 * (1 - (phase === 3 ? progress : phase > 3 ? 1 : 0)) : 0
    if (index !== 0) uniforms.breath.value = breath
    const fit_key = [position, tension, breath, reading].join('/')
    if (tape && last_fit !== fit_key) {
      tape.fit(data, position, tension, breath, reading)
      last_fit = fit_key
    }
    meter?.update(position, position === target, posture)
    if (index === 5) uniforms.mark.value.set(posterior(target)[0], target, 1, 0)
    scale?.update(reading, phase, balance)
    pose_fold()
    cancelAnimationFrame(frame)
    tick(performance.now(), true)
  }
  function resume() {
    if (state && !frame) tick(performance.now(), true)
  }
  reduce.addEventListener('change', resume)
  const viewport = canvas.closest('.viewport')!
  const subject = canvas.parentElement!
  // The camera only covers what the viewport shows, plus a margin for zoom and pan transitions, so a
  // close view gets the full pixel budget instead of a stretched crop of the whole scene.
  function resize() {
    const area = viewport.getBoundingClientRect()
    const rig = subject.getBoundingClientRect()
    const cm = rig.height / 200
    if (cm <= 0) return
    const pad_x = (0.2 * area.width) / cm
    const pad_y = (0.12 * area.height) / cm
    camera.top = clamp(Math.ceil((rig.bottom - area.top) / cm + pad_y), 1, 210)
    camera.bottom = clamp(Math.floor((rig.bottom - area.bottom) / cm - pad_y), -16, camera.top - 1)
    camera.left = clamp(Math.floor((area.left - rig.left) / cm - 60 - pad_x), -66, 65)
    camera.right = clamp(Math.ceil((area.right - rig.left) / cm - 60 + pad_x), camera.left + 1, 66)
    camera.updateProjectionMatrix()
    const span = camera.top - camera.bottom
    const width = camera.right - camera.left
    canvas.style.top = 200 - camera.top + 'em'
    canvas.style.height = span + 'em'
    canvas.style.left = 60 + camera.left + 'em'
    canvas.style.width = width + 'em'
    // About 1.5 device pixels per CSS pixel, within a budget of 2.6 megapixels.
    const budget = Math.min(1, Math.sqrt(2.6e6 / (width * span * (cm * 1.52) ** 2)))
    const w = Math.max(1, Math.round(width * cm * 1.52 * budget))
    const h = Math.max(1, Math.round((w * span) / width))
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false)
  }
  resize()
  return {
    draw,
    pick,
    resize,
    dispose() {
      disposed = true
      cancelAnimationFrame(frame)
      reduce.removeEventListener('change', resume)
      window.removeEventListener('pointermove', follow)
      window.removeEventListener('pointerdown', follow)
      document.documentElement.removeEventListener('mouseleave', lose)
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
