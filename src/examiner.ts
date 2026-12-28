import * as three from 'three'
import { prop_fragment, prop_vertex } from './ink'
import { empty_pose, pad, pose_frames, skin, type hand_mesh, type pose, type vec } from './hand'

// Open coat sleeve around the forearm, in the hand's rest frame. `along` runs from the cuff edge.
function sleeve() {
  const rings: number[] = []
  for (let a = 0; a <= 4.4; a += 0.4) rings.push(a)
  for (let a = 5.5; a <= 48; a += 2.5) rings.push(a)
  const around = 44
  const positions: number[] = []
  const normals: number[] = []
  const cloth: number[] = []
  for (const along of rings) {
    const y = 3.4 + along
    // A turned cuff, then the sleeve widens towards the elbow.
    const r = 3.5 + (along < 4.1 ? 0.2 : 0.06 * Math.min(along - 4.1, 14))
    for (let i = 0; i <= around; i++) {
      const t = (i / around) * Math.PI * 2
      const wobble = 1 + 0.025 * Math.sin(3 * t + along * 0.3)
      const x = Math.cos(t) * r * 1.08 * wobble
      const z = Math.sin(t) * r * 0.86 * wobble - 0.2
      positions.push(x, y, z)
      const nx = Math.cos(t) / 1.08
      const nz = Math.sin(t) / 0.86
      const l = Math.hypot(nx, nz)
      normals.push(nx / l, 0, nz / l)
      cloth.push(1, along)
    }
  }
  const indices: number[] = []
  for (let j = 0; j < rings.length - 1; j++)
    for (let i = 0; i < around; i++) {
      const a = j * (around + 1) + i
      const b = a + around + 1
      // Counter-clockwise seen from outside, so the outer face is the front face.
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  return { positions, normals, cloth, indices }
}

// Pinch shapes found by fitting the pads together: [index MCP, index PIP, thumb opposition,
// thumb abduction, thumb MCP, thumb IP]. The pinch leaves about 2 cm between the pads for the fold.
export const pinch_shape = [0.495, 1.077, 0.861, -0.134, -0.16, -0.291]
export const open_shape = [0.491, 0.647, 1.156, 0.161, -0.151, -0.28]

// Thumb and index finger shaped by `shape`, the other fingers curled out of the way, the wrist bent by
// `wrist` (extension, ulnar deviation).
export function grip_pose(shape: number[], wrist: [number, number] = [0, 0]): pose {
  const next = empty_pose()
  next.flex[1] = wrist[0]
  next.spread[1] = wrist[1]
  next.flex[2] = shape[0]
  next.flex[3] = shape[1]
  next.flex[4] = 0.4 * shape[1]
  for (const [m, p, d] of [
    [5, 6, 7],
    [8, 9, 10],
    [11, 12, 13],
  ]) {
    next.flex[m] = 0.95 + (m - 5) * 0.06
    next.flex[p] = 1.35
    next.flex[d] = 0.65
  }
  next.flex[14] = shape[2]
  next.spread[14] = shape[3]
  next.flex[15] = shape[4]
  next.flex[16] = shape[5]
  return next
}

// Right hand around the caliper handles: fingers wrapped under them, thumb along the top. `squeeze`
// closes the fist a little further, as when opening the jaws.
export function hold_pose(squeeze = 0): pose {
  const next = empty_pose()
  const [mcp, pip, dip] = [0.95, 1.2, 0.6]
  for (const [m, p, d] of [
    [2, 3, 4],
    [5, 6, 7],
    [8, 9, 10],
    [11, 12, 13],
  ]) {
    next.flex[m] = mcp + 0.12 * squeeze + (m - 2) * 0.02
    next.flex[p] = pip + 0.1 * squeeze
    next.flex[d] = dip
  }
  next.flex[14] = 0.45
  next.spread[14] = 0.15
  next.flex[15] = 0.25
  next.flex[16] = 0.15
  return next
}

// Where the pads of the thumb and index finger meet, and the direction from index pad to thumb pad.
export function pinch_point(data: hand_mesh, next: pose) {
  const frames = pose_frames(data.bones, next)
  const index: vec = pad(data.bones, frames, 4)
  const thumb: vec = pad(data.bones, frames, 16)
  const point = new three.Vector3((index[0] + thumb[0]) / 2, (index[1] + thumb[1]) / 2, (index[2] + thumb[2]) / 2)
  const contact = new three.Vector3(thumb[0] - index[0], thumb[1] - index[1], thumb[2] - index[2])
  const palm = new three.Vector3(...frames[1].r[2])
  return { point, gap: contact.length(), contact: contact.normalize(), palm }
}

// Rotation taking `from_a` exactly onto `to_a`, and `from_b` as close as it can get to `to_b`.
export function aim(from_a: three.Vector3, to_a: three.Vector3, from_b: three.Vector3, to_b: three.Vector3) {
  const basis = (a: three.Vector3, b: three.Vector3) => {
    const x = a.clone().normalize()
    const y = b.clone().addScaledVector(x, -b.dot(x)).normalize()
    return new three.Matrix4().makeBasis(x, y, new three.Vector3().crossVectors(x, y))
  }
  const from = basis(from_a, from_b)
  const to = basis(to_a, to_b)
  return new three.Quaternion().setFromRotationMatrix(to.multiply(from.transpose()))
}

export type examiner_hand = {
  group: three.Group
  mesh: three.Mesh
  set_pose: (pose: pose) => void
  mesh_data: hand_mesh
}

// One posable hand with its sleeve. A right hand mirrors the left one across x.
export function examiner_hand(data: hand_mesh, right = false): examiner_hand {
  const cuff = sleeve()
  const hand_count = data.positions.length / 3
  const count = hand_count + cuff.positions.length / 3
  const rest = new Float32Array(count * 3)
  rest.set(data.positions)
  rest.set(cuff.positions, hand_count * 3)
  const normal = new Float32Array(count * 3)
  normal.set(data.normals)
  normal.set(cuff.normals, hand_count * 3)
  const shade = new Float32Array(count * 3)
  shade.set(data.shade)
  for (let i = hand_count; i < count; i++) shade[i * 3] = 1
  const detail = new Float32Array(count * 2)
  detail.set(data.detail)
  for (let i = hand_count; i < count; i++) detail[i * 2] = 9
  const cloth = new Float32Array(count * 2)
  cloth.set(cuff.cloth, hand_count * 2)
  const index = new Uint32Array(data.indices.length + cuff.indices.length)
  index.set(data.indices)
  index.set(
    cuff.indices.map((i) => i + hand_count),
    data.indices.length,
  )
  const geometry = new three.BufferGeometry()
  const position = new three.BufferAttribute(rest.slice(), 3)
  const normals = new three.BufferAttribute(normal.slice(), 3)
  position.setUsage(three.DynamicDrawUsage)
  normals.setUsage(three.DynamicDrawUsage)
  geometry.setAttribute('position', position)
  geometry.setAttribute('normal', normals)
  geometry.setAttribute('rest', new three.BufferAttribute(rest, 3))
  geometry.setAttribute('shade', new three.BufferAttribute(shade, 3))
  geometry.setAttribute('detail', new three.BufferAttribute(detail, 2))
  geometry.setAttribute('cloth', new three.BufferAttribute(cloth, 2))
  geometry.setIndex(new three.BufferAttribute(index, 1))
  const material = new three.ShaderMaterial({
    vertexShader: prop_vertex,
    fragmentShader: prop_fragment,
    uniforms: { fade: { value: 7 } },
    side: three.DoubleSide,
    // Only the end of the sleeve is see-through; the hand itself is drawn solid.
    transparent: true,
  })
  const mesh = new three.Mesh(geometry, material)
  mesh.frustumCulled = false
  const group = new three.Group()
  group.add(mesh)
  // Mirroring flips the winding, which the double-sided material does not mind.
  if (right) mesh.scale.x = -1
  const posed_positions = new Float32Array(hand_count * 3)
  const posed_normals = new Float32Array(hand_count * 3)
  function set_pose(next: pose) {
    const frames = pose_frames(data.bones, next)
    skin(data, frames, posed_positions, posed_normals)
    ;(position.array as Float32Array).set(posed_positions)
    ;(normals.array as Float32Array).set(posed_normals)
    position.needsUpdate = true
    normals.needsUpdate = true
  }
  return { group, mesh, set_pose, mesh_data: data }
}
