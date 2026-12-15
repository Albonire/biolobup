// Builds the examiner's hand off the main thread: meshing the field takes a few hundred milliseconds.
import { build_hand } from './hand'

const mesh = build_hand()
const transfer = [mesh.positions, mesh.normals, mesh.joints, mesh.weights, mesh.shade, mesh.detail, mesh.indices].map(
  (array) => array.buffer,
)
;(self as unknown as Worker).postMessage(mesh, transfer)
