import { parse_body } from './mesh.ts'
import { geometry, type model_id } from './protocol.ts'
import { refine } from './refine.ts'

// From the downloaded file to the mesh on screen.
export const prepare = (model: model_id, buffer: ArrayBuffer) => refine(parse_body(buffer), geometry(model, 2).target)
