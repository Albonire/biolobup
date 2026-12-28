import { useEffect as use_effect, useLayoutEffect as use_layout_effect, useRef as use_ref, useState as use_state } from 'react'
import { download_share, fetch_body, loaded_body, watch_download } from './mesh'
import type { mesh_data } from './mesh'
import type { create_view, view_state } from './renderer'
import { models, geometry, type model_id } from './protocol'

type figure_props = view_state & {
  model: model_id
  index: number
  handle: { current: view | null }
  on_ready?: () => void
}
type view = ReturnType<typeof create_view>

// The 3D code once it has loaded. With it and the body in memory a step opens in the same frame, so the
// person never leaves the screen between two measurements.
let studio_code: typeof import('./renderer') | null = null
const load_code = () => import('./renderer').then((code) => (studio_code = code))

// A still of the model for the record sheet, or nothing while the 3D view is not running.
export function take_portrait(model: model_id, frame: [number, number, number]) {
  const data = loaded_body(model)
  return (data && studio_code?.portrait(data, frame)) || ''
}

export function figure(props: figure_props) {
  const { model, index, handle } = props
  const host = use_ref<HTMLDivElement>(null)
  const latest = use_ref(props)
  const [status, set_status] = use_state(() => (studio_code && loaded_body(model) ? 'ready' : 'loading'))
  const [retry, set_retry] = use_state(0)
  const [share, set_share] = use_state(() => download_share(model))
  use_effect(() => {
    set_share(download_share(model))
    return watch_download((loaded, next) => {
      if (loaded === model) set_share(next)
    })
  }, [model])
  use_effect(() => {
    latest.current = props
    // The rig can move with the view angle and the step phase, so refit the camera before drawing.
    const frame = requestAnimationFrame(() => {
      handle.current?.resize()
      handle.current?.draw(props)
    })
    return () => cancelAnimationFrame(frame)
  }, [props])
  use_layout_effect(() => {
    const el = host.current!
    let closed = false
    const { height, target } = geometry(model, index)
    let resize_frame = 0
    const refresh = () => {
      cancelAnimationFrame(resize_frame)
      resize_frame = requestAnimationFrame(() => {
        handle.current?.resize()
        handle.current?.draw(latest.current)
      })
    }
    const observer = new ResizeObserver(refresh)
    const lost = () => set_status('error')
    let canvas: HTMLCanvasElement | null = null
    const start = (renderer: typeof import('./renderer'), data: mesh_data) => {
      handle.current = renderer.create_view(el, data, height, index, target)
      canvas = el.querySelector('canvas')!
      canvas.setAttribute('aria-label', models[model].name + ', modelo anatómico en 3D')
      canvas.addEventListener('webglcontextlost', lost)
      handle.current.draw(latest.current)
      observer.observe(el)
      set_status('ready')
      latest.current.on_ready?.()
      // Fetch the other model while the learner works, so switching is instant.
      const other = model === 'woman' ? 'man' : 'woman'
      const idle = window.requestIdleCallback ?? ((task: () => void) => window.setTimeout(task, 1500))
      idle(() => void fetch_body(other).catch(() => {}))
    }
    const at_hand = loaded_body(model)
    if (studio_code && at_hand) {
      try {
        start(studio_code, at_hand)
      } catch {
        set_status('error')
      }
    } else {
      const code = load_code()
      const body = fetch_body(model)
      Promise.all([code, body])
        .then(([renderer, data]) => {
          if (!closed) start(renderer, data)
        })
        .catch(async () => {
          // Tell a failed download apart from a browser that cannot start WebGL.
          const missing = await Promise.all([code, body]).then(
            () => false,
            () => true,
          )
          if (!closed) set_status(missing ? 'missing' : 'error')
        })
    }
    return () => {
      closed = true
      cancelAnimationFrame(resize_frame)
      observer.disconnect()
      canvas?.removeEventListener('webglcontextlost', lost)
      handle.current?.dispose()
      handle.current = null
    }
  }, [model, index, retry])
  return (
    <>
      <div key={retry} ref={host} className={'figure ' + status} />
      {status === 'loading' && (
        <div className="loading_model" role="status">
          <span>Preparando modelo…</span>
          <span className={'progress' + (share > 0 ? '' : ' waiting')} aria-hidden="true">
            <i style={share > 0 ? { transform: 'scaleX(' + Math.max(0.04, share) + ')' } : undefined} />
          </span>
          {share > 0 && share < 1 && <small>{Math.round(share * 100)} %</small>}
        </div>
      )}
      {(status === 'error' || status === 'missing') && (
        // The viewport captures the pointer on press, which would steal the click from this button.
        <div className="loading_model" role="alert" onPointerDown={(event) => event.stopPropagation()}>
          {status === 'missing'
            ? 'No se pudo descargar el modelo. Comprueba la conexión y vuelve a intentarlo.'
            : 'No se pudo iniciar la vista 3D. Comprueba que WebGL esté disponible.'}
          <button
            onClick={() => {
              set_status('loading')
              set_retry(retry + 1)
            }}
          >
            Reintentar
          </button>
        </div>
      )}
    </>
  )
}
