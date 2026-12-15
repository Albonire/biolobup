import { useEffect as use_effect, useRef as use_ref, useState as use_state } from 'react'
import { fetch_body } from './mesh'
import type { create_view, view_state } from './renderer'
import { models, geometry, type model_id } from './protocol'

type figure_props = view_state & { model: model_id; index: number; handle: { current: view | null } }
type view = ReturnType<typeof create_view>

export function figure(props: figure_props) {
  const { model, index, handle } = props
  const canvas = use_ref<HTMLCanvasElement>(null)
  const latest = use_ref(props)
  const [status, set_status] = use_state('loading')
  const [retry, set_retry] = use_state(0)
  use_effect(() => {
    latest.current = props
    const frame = requestAnimationFrame(() => handle.current?.draw(props))
    return () => cancelAnimationFrame(frame)
  }, [props])
  use_effect(() => {
    const el = canvas.current!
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
    const rig = el.closest('.rig')!
    rig.addEventListener('transitionend', refresh)
    const lost = (event: Event) => {
      event.preventDefault()
      set_status('error')
    }
    el.addEventListener('webglcontextlost', lost)
    Promise.all([import('./renderer'), fetch_body(model)])
      .then(([renderer, data]) => {
        if (closed) return
        handle.current = renderer.create_view(el, data, height, index, target)
        handle.current.draw(latest.current)
        observer.observe(el.parentElement!)
        observer.observe(el.closest('.viewport')!)
        set_status('ready')
      })
      .catch(() => {
        if (!closed) set_status('error')
      })
    return () => {
      closed = true
      cancelAnimationFrame(resize_frame)
      observer.disconnect()
      rig.removeEventListener('transitionend', refresh)
      el.removeEventListener('webglcontextlost', lost)
      handle.current?.dispose()
      handle.current = null
    }
  }, [model, index, retry])
  return (
    <>
      <canvas
        key={retry}
        ref={canvas}
        className={'figure ' + status}
        role="img"
        aria-label={models[model].name + ', modelo anatómico en 3D'}
      />
      {status === 'loading' && (
        <div className="loading_model" role="status">
          Preparando modelo…
        </div>
      )}
      {status === 'error' && (
        <div className="loading_model" role="alert">
          No se pudo iniciar la vista 3D. Comprueba que WebGL esté disponible.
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
