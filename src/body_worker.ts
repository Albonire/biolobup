import { prepare } from './prepare'
import type { model_id } from './protocol'

// Reads and refines a body off the main thread, so the page stays fluid while the other model loads.
self.onmessage = (event: MessageEvent<{ model: model_id; buffer: ArrayBuffer }>) => {
  const body = prepare(event.data.model, event.data.buffer)
  ;(self as unknown as Worker).postMessage(body, [body.positions.buffer, body.details.buffer, body.shade.buffer, body.indices.buffer])
}
