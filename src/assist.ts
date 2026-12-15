import * as three from 'three'
import { aim, examiner_hand, grip_pose, pinch_point, pinch_shape, type examiner_hand as hand_rig } from './examiner'
import { empty_pose, pad, pose_frames, type hand_mesh, type pose } from './hand'

// The examiner's hands for the stadiometer, the scale and the tape. Each rig is posed once and then
// only moved, so a frame costs a matrix update; the skinning runs when the grip changes.

const finger_axis = new three.Vector3(0, -1, 0)
const palm_axis = new three.Vector3(0, 0, 1)

// Index finger out to press a key or to feel for a bone, the other fingers curled, thumb tucked.
export function point_pose(curl = 0): pose {
  const next = empty_pose()
  next.flex[2] = 0.12 + 0.35 * curl
  next.flex[3] = 0.1 + 0.45 * curl
  next.flex[4] = 0.06 + 0.3 * curl
  for (const [m, p, d] of [
    [5, 6, 7],
    [8, 9, 10],
    [11, 12, 13],
  ]) {
    next.flex[m] = 1.2 + (m - 5) * 0.05
    next.flex[p] = 1.45
    next.flex[d] = 0.7
  }
  next.flex[14] = 0.8
  next.spread[14] = 0.05
  next.flex[15] = 0.35
  next.flex[16] = 0.3
  return next
}

// A relaxed hand laid on a surface: fingers nearly straight, slightly spread, thumb alongside.
export function rest_pose(): pose {
  const next = empty_pose()
  for (const [m, p, d] of [
    [2, 3, 4],
    [5, 6, 7],
    [8, 9, 10],
    [11, 12, 13],
  ]) {
    next.flex[m] = 0.18 + (m - 2) * 0.02
    next.flex[p] = 0.22
    next.flex[d] = 0.1
  }
  next.spread[2] = 0.06
  next.spread[11] = -0.08
  next.flex[14] = 0.3
  next.spread[14] = 0.25
  next.flex[15] = 0.1
  next.flex[16] = 0.1
  return next
}

// Turns the hand so its fingers run along `finger` and its palm faces `palm` as nearly as it can, then
// moves it so the rest-frame point `at` lands on `target`. A right hand is mirrored across x, so its
// rest-frame points mirror too; the finger and palm axes do not change.
function place(rig: hand_rig, size: number, at: three.Vector3, finger: three.Vector3, palm: three.Vector3, target: three.Vector3) {
  rig.group.quaternion.copy(aim(finger_axis, finger, palm_axis, palm))
  rig.group.position.copy(at).multiplyScalar(size).applyQuaternion(rig.group.quaternion).negate().add(target)
}
const mirror = (v: three.Vector3, right: boolean) => (right ? new three.Vector3(-v.x, v.y, v.z) : v.clone())
const tip_of = (mesh: hand_mesh, pose: pose) => new three.Vector3(...pad(mesh.bones, pose_frames(mesh.bones, pose), 4))
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// Right hand laid on the head piece of the stadiometer, pressing it gently onto the crown.
export function headboard_hand(mesh: hand_mesh, size: number) {
  const rig = examiner_hand(mesh, true)
  rig.group.scale.setScalar(size)
  rig.mesh.raycast = () => {}
  const pose = rest_pose()
  rig.set_pose(pose)
  // Centre of the palm in the rest frame, a little in front of the bones.
  const palm = mirror(new three.Vector3(0.2, -6.2, 1.9), true)
  place(rig, size, palm, new three.Vector3(1, -0.05, 0.42).normalize(), new three.Vector3(0, -1, 0), new three.Vector3(-17, 3.5, 1.2))
  return rig
}

// Right index finger that zeroes the scale: it waits by the key, presses it and draws back.
export function key_finger(mesh: hand_mesh, size: number, key: three.Vector3) {
  const rig = examiner_hand(mesh, true)
  rig.group.scale.setScalar(size)
  rig.mesh.raycast = () => {}
  const pose = point_pose(0.15)
  rig.set_pose(pose)
  const tip = mirror(tip_of(mesh, pose), true)
  const finger = new three.Vector3(-0.32, -0.5, -0.8).normalize()
  const palm = new three.Vector3(-0.2, -0.85, 0.45)
  const target = new three.Vector3()
  // `press` runs 0 (waiting) to 1 (gone): in, press the key, out. Returns how far the key goes down.
  function update(press: number, time: number) {
    const reach = press < 0.5 ? smooth(0, 0.42, press) : 1 - smooth(0.55, 0.95, press)
    const depth = smooth(0.38, 0.47, press) * (1 - smooth(0.5, 0.58, press))
    const away = 5.5 * (1 - reach) + (press > 0.5 ? 14 * smooth(0.6, 1, press) : 0) - 0.35 * depth
    rig.group.visible = press < 0.99
    target.copy(key).addScaledVector(finger, -away)
    if (press === 0) target.y += 0.35 * Math.sin(time * 2.1)
    place(rig, size, tip, finger, palm, target)
    return depth
  }
  return { rig, update }
}

// Two hands holding the tape at the crossing, thumbs above and index fingers below the ribbon, about
// a hand's width either side of the reading point. The forearms come out from the body, a little apart
// and down, as from an examiner standing in front of the crossing.
export function tape_hands(mesh: hand_mesh, size: number) {
  const pose = grip_pose(pinch_shape, [0.15, 0.1])
  const { point, contact } = pinch_point(mesh, pose)
  const hands = [examiner_hand(mesh), examiner_hand(mesh, true)]
  for (const rig of hands) {
    rig.group.scale.setScalar(size)
    rig.mesh.raycast = () => {}
    rig.set_pose(pose)
  }
  const up = new three.Vector3(0, 1, 0)
  const forearm = new three.Vector3(0, 1, 0)
  const right = new three.Vector3()
  const arm = new three.Vector3()
  const target = new three.Vector3()
  // `crossing` on the ribbon, `outward` away from the body there; `reach` brings the hands in (0 to 1).
  function update(crossing: three.Vector3, outward: three.Vector3, reach: number, spread: number) {
    // The examiner faces the body, so their right is outward x up.
    right.set(outward.z, 0, -outward.x)
    hands.forEach((rig, i) => {
      const side = i === 0 ? -1 : 1
      rig.group.visible = reach > 0.01
      arm.copy(outward).multiplyScalar(0.85).addScaledVector(right, 0.5 * side).addScaledVector(up, -0.28).normalize()
      rig.group.quaternion.copy(aim(forearm, arm, mirror(contact, i === 1), up))
      target
        .copy(crossing)
        .addScaledVector(right, side * spread)
        .addScaledVector(outward, 0.45)
        .addScaledVector(arm, 22 * (1 - reach) ** 2)
      rig.group.position.copy(mirror(point, i === 1)).multiplyScalar(size).applyQuaternion(rig.group.quaternion).negate().add(target)
    })
  }
  return { hands, update }
}

// Right hand feeling the flank: the pad of the index finger presses on each landmark in turn.
export function palpate_hand(mesh: hand_mesh, size: number) {
  const rig = examiner_hand(mesh, true)
  rig.group.scale.setScalar(size)
  rig.mesh.raycast = () => {}
  const pose = point_pose(0.35)
  rig.set_pose(pose)
  const tip = mirror(tip_of(mesh, pose), true)
  // Fingers reach back along the flank from in front of the hanging arm, pads on the skin.
  const finger = new three.Vector3(0.35, -0.3, -0.88).normalize()
  const palm = new three.Vector3(1, 0, 0.1)
  const target = new three.Vector3()
  // `touch` is where the pad is, `outward` the way off the skin there, `lift` how far off it.
  function update(touch: three.Vector3, outward: three.Vector3, lift: number) {
    rig.group.visible = lift < 30
    target.copy(touch).addScaledVector(outward, lift)
    place(rig, size, tip, finger, palm, target)
  }
  return { rig, update }
}
