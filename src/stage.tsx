import {
  useEffect as use_effect,
  useLayoutEffect as use_layout_effect,
  useRef as use_ref,
  useState as use_state,
  type PointerEvent as pointer_event,
} from 'react'
import * as icons from '@phosphor-icons/react'
import {
  balance_after_drag,
  caliper_after_drag,
  caliper_aligned,
  caliper_nudge,
  clamp,
  format,
  geometry,
  grip_target,
  place,
  place_grip,
  steps,
  tension_label,
  wait_time,
  type dock,
  type model_id,
} from './protocol'
import * as anatomy from './figure'
import { display_loupe, loupe, rule_loupe, tape_loupe } from './loupe'

import type { create_view } from './renderer'

type preferences = { expanded: boolean; paused: boolean; guides: boolean }
export type view_controls = { view: preferences; set_view: (view: preferences) => void }

type stage_props = view_controls & {
  model: model_id
  index: number
  timing: boolean
  ready: boolean
  boarding: boolean
  position: number
  tension: number
  phase: number
  progress: number
  move: (value: number) => void
  reading: number | null
  action: () => void
  tighten: (value: number) => void
  pitch: number
  posture: boolean
  align: (value: number) => void
  balance: number
  shift: (value: number) => void
  dock: dock
  place_caliper: (value: dock) => void
  grip: number
  move_grip: (value: number) => void
}

// Where the camera was when the last step closed. The next one opens there and travels to its own framing.
type framing = { fontSize: string; bottom: string; marginLeft: string }
let last_shot: { model: model_id; angle: number; frame: framing } | null = null
// The equivalent of `angle` nearest to `from`, so a turn never goes the long way round.
const nearest = (angle: number, from: number) => angle + 360 * Math.round((from - angle) / 360)

export function stage(props: stage_props) {
  const {
    model,
    index,
    timing,
    ready,
    boarding,
    view,
    set_view,
    position,
    tension,
    phase,
    progress,
    move,
    reading,
    action,
    tighten,
    balance,
    shift,
    pitch,
    posture,
    align,
    dock,
    place_caliper,
    grip,
    move_grip,
  } = props
  const { height, target, arm, min, max } = geometry(model, index)
  const is_height = index === 0
  const is_weight = index === 1
  const fold = index === 2
  const aligned = position === target
  const initial_angle = [37, 0, 188, 25, 155, 157][index]
  const initial_zoom = [1, 1, 4.6, 2.48, 2.48, 3.05][index]
  const max_zoom = fold ? 6.5 : 3.2
  const handle = use_ref<ReturnType<typeof create_view> | null>(null)
  const { paused, guides, expanded } = view
  const [active, set_active] = use_state('')
  // Handles and hints wait for the body, so they never float over an empty stage while it loads.
  const [shown, set_shown] = use_state(false)
  const [from] = use_state(() => (last_shot?.model === model ? last_shot : null))
  const [travelled, set_travelled] = use_state(!from)
  const [travelling, set_travelling] = use_state(true)
  const [angle, set_angle] = use_state(from ? from.angle : initial_angle)
  const [zoom, set_zoom] = use_state(initial_zoom)
  const rig = use_ref<HTMLDivElement>(null)
  const viewport = use_ref<HTMLDivElement>(null)
  const grab = use_ref<{
    x: number
    y: number
    start: number
    horizontal: number
    id: number
    tool: string
    axis?: 'x' | 'y'
  } | null>(null)
  const pointers = use_ref(new Map<number, [number, number]>())
  const animation = use_ref(0)
  const degrees = ((angle % 360) + 360) % 360
  const radians = (degrees * Math.PI) / 180
  const back_visible = degrees > 104 && degrees < 256
  const pivot = height > 170 ? 165.25 : 152.45
  const arm_x = arm
    ? -(model === 'woman' ? 19.3 : 21.7) * Math.cos(radians) - (fold ? 5 : 0) * Math.sin(radians)
    : 0
  const camera_bottom = is_height ? 'calc(100cqh - 200em - 39px)' : 'calc(54% - ' + target + 'em)'
  const span = arm ? 11 : (index === 3 ? 30 : 37) * (1 - 0.28 * Math.abs(Math.sin(radians)))
  const marker = fold ? 4 : span
  const change_zoom = (delta: number) => set_zoom((old) => clamp(old + delta, 1, max_zoom))
  function animate_to(next: number, time = 380, from = angle) {
    cancelAnimationFrame(animation.current)
    const begin = performance.now()
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : time
    // Quick turns ease out; a long orbit eases in and out so it starts and lands gently.
    const curve = (t: number) => (time > 1000 ? t * t * (3 - 2 * t) : 1 - (1 - t) ** 3)
    const tick = (now: number) => {
      const t = clamp((now - begin) / duration, 0, 1)
      set_angle(from + (next - from) * curve(t))
      if (t < 1) animation.current = requestAnimationFrame(tick)
    }
    animation.current = requestAnimationFrame(tick)
  }
  // Camera moves that belong to the procedure: the flank turns towards the viewer while it is
  // palpated, and the view circles the body once to check that the hip tape is level all round.
  const waist = index === 3
  const hip = index === 4
  const angle_now = use_ref(angle)
  angle_now.current = angle
  use_effect(() => {
    const current = angle_now.current
    if (waist && phase === 1) animate_to(nearest(62, current), 900, current)
    if (waist && phase === 2) animate_to(nearest(initial_angle, current), 900, current)
    if (hip && phase === 1) animate_to(current + 360, wait_time(4, 1) - 150, current)
  }, [waist, hip, phase])
  // The subject turns to their profile to have the head levelled, and back afterwards.
  const was_posture = use_ref(posture)
  use_effect(() => {
    if (was_posture.current === posture) return
    was_posture.current = posture
    const current = angle_now.current
    animate_to(nearest(posture ? 90 : initial_angle, current), 700, current)
  }, [posture])
  use_effect(() => {
    const el = viewport.current!
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || posture) return
      e.preventDefault()
      change_zoom(-e.deltaY * 0.003)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && expanded && !document.querySelector('dialog[open]'))
        set_view({ ...view, expanded: false })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', escape)
    return () => {
      cancelAnimationFrame(animation.current)
      el.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', escape)
    }
  }, [posture, view, set_view, expanded])
  function rotate(event: pointer_event) {
    if (posture) return
    const active = pointers.current
    const old = active.get(event.pointerId)
    if (!old) return
    if (active.size === 1) {
      const delta = ((event.clientX - old[0]) * 260) / viewport.current!.clientWidth
      set_angle((value) => value + delta)
    } else {
      const other = [...active].find(([id]) => id !== event.pointerId)![1]
      const delta =
        Math.hypot(other[0] - event.clientX, other[1] - event.clientY) -
        Math.hypot(other[0] - old[0], other[1] - old[1])
      change_zoom(delta * 0.008)
    }
    active.set(event.pointerId, [event.clientX, event.clientY])
  }
  // Nothing can be dragged while a phase runs on its own, nor once the scale or caliper has settled.
  const busy = timing || (ready && (is_weight || fold))
  function pick(event: pointer_event) {
    if (busy) return ''
    return handle.current?.pick(event.clientX, event.clientY) ?? ''
  }
  function begin(event: pointer_event, tool = pick(event)) {
    cancelAnimationFrame(animation.current)
    const points = pointers.current
    viewport.current!.setPointerCapture(event.pointerId)
    points.set(event.pointerId, [event.clientX, event.clientY])
    if (points.size > 1) {
      grab.current = null
      set_active('')
      return
    }
    if (!tool) return
    if (tool === 'chin' && !posture) {
      action()
      return
    }
    grab.current = {
      x: event.clientX,
      y: event.clientY,
      id: event.pointerId,
      tool,
      start:
        tool === 'balance'
          ? balance
          : tool === 'chin'
            ? pitch
            : tool === 'caliper'
              ? dock.drop
              : tool === 'hand'
                ? grip
                : position,
      horizontal: tool === 'caliper' ? dock.offset : tension,
    }
    set_active(tool)
  }
  function move_to(event: pointer_event) {
    const drag = grab.current
    if (!drag) {
      if (!pointers.current.size && event.pointerType === 'mouse') {
        const tool = pick(event)
        viewport.current!.style.cursor =
          tool === 'scale' || (tool === 'chin' && !posture)
            ? 'pointer'
            : tool === 'balance'
              ? 'ew-resize'
              : tool === 'tape' || tool === 'caliper'
                ? 'move'
                : tool === 'hand'
                  ? 'grab'
                : tool
                  ? 'ns-resize'
                  : ''
      }
      rotate(event)
      return
    }
    if (event.pointerId !== drag.id) return
    const dx = event.clientX - drag.x
    const dy = drag.y - event.clientY
    if (!drag.axis && Math.abs(dx) + Math.abs(dy) > 3)
      drag.axis = index >= 3 && Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    if (!drag.axis) return
    const cm = 200 / rig.current!.getBoundingClientRect().height
    if (drag.tool === 'chin') {
      const tilt = clamp(Math.round(drag.start + dy * 0.23), -15, 15)
      align(Math.abs(tilt) < 2 ? 0 : tilt)
    } else if (drag.tool === 'balance') {
      shift(balance_after_drag(drag.start, dx * cm))
    } else if (drag.tool === 'hand') {
      move_grip(place_grip(drag.start + dy * cm))
    } else if (drag.tool === 'caliper') {
      place_caliper(caliper_after_drag(drag.horizontal, drag.start, dx * cm, dy * cm, radians))
    } else if (drag.tool !== 'scale') {
      if (drag.axis === 'x') tighten(clamp(Math.round(drag.horizontal + dx * 0.65), 0, 100))
      else move(place(model, index, drag.start + dy * cm))
    }
  }
  function release(event: pointer_event) {
    pointers.current.delete(event.pointerId)
    const drag = grab.current
    if (drag?.id !== event.pointerId) return
    grab.current = null
    set_active('')
    if (event.type !== 'pointerup') return
    if (
      (drag.tool === 'scale' && !drag.axis) ||
      (drag.tool === 'mark' && !drag.axis && aligned) ||
      (drag.tool === 'balance' && balance === 0) ||
      (drag.tool === 'hand' && grip === grip_target) ||
      (drag.tool === 'caliper' && caliper_aligned(dock)) ||
      (drag.tool === 'tape' &&
        !drag.axis &&
        index === 3 &&
        phase === 2 &&
        aligned &&
        tension >= 42 &&
        tension <= 58)
    )
      action()
  }
  const feedback =
    active === 'tape' && reading !== null
      ? format(reading) + ' cm · ' + ('Tensión ' + tension_label(tension).toLowerCase())
      : active === 'height'
        ? format(position) + ' cm'
        : active === 'hand'
          ? grip === grip_target
            ? '2 cm sobre la cruz · Suelta para pellizcar'
            : format(grip) + ' cm sobre la cruz'
        : active === 'mark' && guides
          ? aligned
            ? 'Punto medio'
            : format(Math.abs(position - target)) +
              ' cm ' +
              (position > target ? 'por encima' : 'por debajo')
          : active === 'balance'
            ? balance === 0
              ? 'Centrado'
              : balance > 0
                ? 'Mueve a la izquierda'
                : 'Mueve a la derecha'
            : ''
  const frame: framing = {
    fontSize: posture
      ? 'min(calc(var(--cm) * 3.8), 2.25cqw)'
      : 'min(calc(var(--cm) * ' + zoom + '), ' + (fold ? '3.4cqw' : is_weight ? '1.92cqw' : '2.4cqw') + ')',
    bottom: posture
      ? 'calc(54% - ' + pivot + 'em)'
      : zoom === 1 || is_weight
        ? 'var(--base)'
        : camera_bottom,
    marginLeft:
      is_weight && zoom > 1
        ? -Math.min(27, (zoom - 1) * 15) + 'em'
        : zoom > 1 && arm
          ? -arm_x * 0.85 - (fold ? [0, 7, 14, 14, 14][phase] : 0) + 'em'
          : '0em',
  }
  last_shot = { model, angle, frame: travelled ? frame : from!.frame }
  // The first layout uses the old framing; measuring it commits it, so the change below is a transition.
  use_layout_effect(() => {
    if (travelled) return
    rig.current!.getBoundingClientRect()
    set_travelled(true)
  }, [travelled])
  use_effect(() => {
    const timer = window.setTimeout(() => set_travelling(false), 1300)
    return () => window.clearTimeout(timer)
  }, [])
  const rotate_label = (Math.round(degrees) % 360) + '°'
  return (
    <section
      className={'stage' + (expanded ? ' expanded' : '') + (shown ? '' : ' waiting')}
      aria-label="Área de simulación"
    >
      <div
        className={'viewport' + (is_weight ? ' weighing' : '') + (active ? ' dragging' : '')}
        ref={viewport}
        tabIndex={0}
        aria-label={
          fold && phase === 1
            ? 'Subir o bajar la mano con las flechas. Intro para pellizcar a 2 cm de la marca'
            : fold && phase === 2
              ? 'Mover el plicómetro con las flechas. Intro para medir cuando las mordazas estén centradas'
              : 'Girar modelo con las flechas izquierda y derecha'
        }
        onPointerDown={(event) => begin(event)}
        onPointerMove={move_to}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onKeyDown={(event) => {
          if (posture || event.target !== event.currentTarget) return
          if (
            !guides &&
            !is_weight &&
            (!fold || !phase) &&
            (event.key === 'ArrowUp' || event.key === 'ArrowDown')
          ) {
            event.preventDefault()
            move(
              place(
                model,
                index,
                position + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 0.1 : 1),
                !event.shiftKey,
              ),
            )
          }
          if (fold && phase === 1 && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            event.preventDefault()
            const step = (event.shiftKey ? 0.1 : 0.5) * (event.key === 'ArrowUp' ? 1 : -1)
            move_grip(place_grip(grip + step))
            return
          }
          if (fold && phase === 1 && event.key === 'Enter' && grip === grip_target) {
            event.preventDefault()
            action()
            return
          }
          if (fold && phase === 2 && event.key.startsWith('Arrow') && !event.altKey) {
            event.preventDefault()
            const step = event.shiftKey ? 0.5 : 2
            const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
            const dy = event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0
            place_caliper(caliper_nudge(dock, dx, dy))
            return
          }
          if (fold && phase === 2 && event.key === 'Enter' && caliper_aligned(dock)) {
            event.preventDefault()
            action()
            return
          }
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            animate_to(angle + (event.key === 'ArrowLeft' ? -15 : 15))
          }
        }}
      >
        <anatomy.figure
          {...{
            model,
            index,
            angle,
            pitch,
            phase,
            progress,
            position,
            tension,
            handle,
            paused,
            posture,
            balance,
            reading,
          }}
          on_ready={() => {
            set_shown(true)
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) set_angle(initial_angle)
            // From the previous measurement, or with a slow sweep into the framing of the first one.
            else if (from) animate_to(nearest(initial_angle, from.angle), 1200, from.angle)
            else animate_to(initial_angle, 1500, initial_angle - 32)
          }}
          offset={fold && phase === 2 ? dock.offset : 0}
          drop={fold && phase === 2 ? dock.drop : 0}
          grip={grip}
        />
        <div
          className={'rig' + (travelling ? ' travelling' : '')}
          ref={rig}
          style={travelled ? frame : from!.frame}
        >
          {posture && (
            <div
              className={'frankfurt' + (pitch === 0 ? ' straight' : '')}
              style={{ bottom: pivot + 'em' }}
            >
              <div className="sight" style={{ rotate: -pitch + 'deg' }}>
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Inclinación de la cabeza"
                  aria-orientation="vertical"
                  aria-valuemin={-15}
                  aria-valuemax={15}
                  aria-valuenow={pitch}
                  className="handle"
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    event.currentTarget.setPointerCapture(event.pointerId)
                  }}
                  onPointerMove={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
                    const axis = event.currentTarget.parentElement!.parentElement!.getBoundingClientRect()
                    const tilt = Math.round(
                      (Math.atan2(axis.y - event.clientY, axis.width) * 180) / Math.PI,
                    )
                    align(Math.abs(tilt) < 2 ? 0 : clamp(tilt, -15, 15))
                  }}
                  onKeyDown={(e) => {
                    if (!['ArrowDown', 'ArrowUp', 'Home'].includes(e.key)) return
                    e.preventDefault()
                    align(e.key === 'Home' ? 0 : clamp(pitch + (e.key === 'ArrowUp' ? 1 : -1), -15, 15))
                  }}
                >
                  <icons.ArrowsVerticalIcon size={21} weight="bold" />
                </div>
              </div>
            </div>
          )}
          {guides &&
            !is_height &&
            !is_weight &&
            !(waist && phase < 2) &&
            (!fold || (phase === 0 && back_visible)) &&
            (!aligned || fold) && (
              <div
                className="landmark"
                style={{ bottom: target + 'em', marginLeft: arm_x + 'em', width: span + 7 + 'em' }}
              >
                {(arm || index === 3) && (
                  <div className="anatomy" style={{ height: (arm ? height * 0.17 : 11) + 'em' }}>
                    <i />
                    <i />
                  </div>
                )}
              </div>
            )}
          {guides && fold && phase === 1 && back_visible && (
            <>
              <div className="grip_span" style={{ bottom: target + 'em', height: grip_target + 'em', marginLeft: arm_x + 'em' }}>
                <span>2 cm</span>
              </div>
              <div
                className={'instrument grip' + (grip === grip_target ? ' aligned' : '')}
                style={{ bottom: target + grip + 'em', marginLeft: arm_x + 'em', width: marker + 'em' }}
                role="slider"
                tabIndex={0}
                aria-label="Altura del pellizco sobre la marca"
                aria-orientation="vertical"
                aria-valuenow={grip}
                aria-valuemin={0.5}
                aria-valuemax={9}
                aria-valuetext={format(grip) + ' centímetros sobre la marca'}
                onPointerDown={(event) => {
                  event.stopPropagation()
                  begin(event, 'hand')
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && grip === grip_target) {
                    event.preventDefault()
                    action()
                    return
                  }
                  const delta = event.key === 'ArrowDown' ? -1 : event.key === 'ArrowUp' ? 1 : 0
                  if (!delta) return
                  event.preventDefault()
                  move_grip(place_grip(grip + delta * (event.shiftKey ? 0.1 : 0.5)))
                }}
              >
                <div className="handle">
                  <icons.HandGrabbingIcon size={21} weight="bold" />
                </div>
              </div>
            </>
          )}
          {guides && !posture && !is_weight && !(waist && phase < 2) && !(hip && timing) && (!fold || (phase === 0 && back_visible)) && (
            <div
              className={
                'instrument ' +
                (is_height ? 'bar' : fold ? 'marker' : 'tape') +
                (aligned ? ' aligned' : '') +
                (tension < 42 ? ' loose' : tension > 58 ? ' tight' : '')
              }
              style={{
                bottom: position + 'em',
                marginLeft: arm_x + 'em',
                width: is_height ? undefined : marker + 'em',
              }}
              role="slider"
              tabIndex={0}
              aria-label={steps[index].tool + ', altura'}
              aria-orientation="vertical"
              aria-valuenow={position}
              aria-valuemin={min}
              aria-valuemax={max}
              aria-valuetext={format(position) + ' centímetros'}
              onPointerDown={(event) => {
                event.stopPropagation()
                begin(event, is_height ? 'height' : fold ? 'mark' : 'tape')
              }}
              onKeyDown={(event) => {
                const delta = event.key === 'ArrowDown' ? -1 : event.key === 'ArrowUp' ? 1 : 0
                if (!delta && !['End', 'Home'].includes(event.key)) return
                event.preventDefault()
                move(
                  delta
                    ? place(
                        model,
                        index,
                        position + delta * (event.shiftKey ? 0.1 : 1),
                        !event.shiftKey && (target - position) * delta > 0,
                      )
                    : event.key === 'Home'
                      ? min
                      : max,
                )
              }}
            >
              <div className="handle">
                {index >= 3 ? (
                  <icons.ArrowsOutCardinalIcon size={21} />
                ) : (
                  <icons.ArrowsVerticalIcon size={21} weight="bold" />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      {feedback && <div className="drag_hint reading_hint">{feedback}</div>}
      {guides && fold && phase === 1 && back_visible && !active && (
        <div className="drag_hint">
          <icons.HandGrabbingIcon />{' '}
          {grip === grip_target ? 'Suelta o pulsa «Pellizcar»' : 'Arrastra la mano a 2 cm de la cruz'}
        </div>
      )}
      {guides && fold && phase === 2 && back_visible && (
        <div className="drag_hint">
          <icons.ArrowsOutCardinalIcon />{' '}
          {caliper_aligned(dock) ? 'Suelta el mango para medir' : 'Lleva las mordazas abiertas a la cruz'}
        </div>
      )}
      {fold && phase >= 3 && reading !== null && loupe({ reading, settled: phase === 4 })}
      {is_height && !posture && reading !== null && position - target < 3 &&
        rule_loupe({
          reading,
          settled: ready,
          caption: phase === 1 ? 'El tope sube al inspirar' : aligned ? 'Tope sobre la coronilla' : 'A la altura del tope',
        })}
      {is_weight && phase >= 1 && !boarding && reading !== null &&
        display_loupe({
          reading,
          settled: ready,
          caption: phase === 1 ? (balance === 0 ? 'Peso centrado' : 'Centra el peso') : 'Estabilizando…',
          balance: phase === 1 ? balance : null,
        })}
      {index >= 3 && aligned && reading !== null && !(waist && phase < 2) &&
        tape_loupe({
          reading,
          settled: ready,
          caption: waist && timing ? 'Espirando…' : hip && timing ? 'Comprobando el nivel…' : 'Lectura en el cruce',
        })}
      {guides && hip && timing && (
        <div className="drag_hint">
          <icons.ArrowsClockwiseIcon /> Cinta paralela al suelo en todo el contorno
        </div>
      )}
      {guides && is_height && phase === 1 && (
        <div className="drag_hint breathing">
          <icons.WindIcon /> Inspiración profunda: el tope sube con la coronilla
        </div>
      )}
      {guides && waist && phase === 3 && (
        <div className="drag_hint breathing out">
          <icons.WindIcon /> Espiración normal: lee al final
        </div>
      )}
      {guides && waist && phase === 1 && (
        <div className="drag_hint">
          <icons.HandPointingIcon /> Última costilla, cresta ilíaca y punto medio
        </div>
      )}
      {fold && !back_visible && (
        <button className="return_view" onClick={() => animate_to(nearest(188, angle), 700)}>
          Volver al tríceps
        </button>
      )}
      <div className={posture ? 'toolbar aligning' : 'toolbar'}>
        <button
          className="pause"
          aria-label={paused ? 'Reanudar movimiento' : 'Pausar movimiento'}
          title={paused ? 'Reanudar movimiento' : 'Pausar movimiento'}
          onClick={() => set_view({ ...view, paused: !paused })}
        >
          {paused ? <icons.PlayIcon /> : <icons.PauseIcon />}
        </button>
        <button
          aria-label={guides ? 'Ocultar guías' : 'Mostrar guías'}
          title={guides ? 'Ocultar guías' : 'Mostrar guías'}
          onClick={() => set_view({ ...view, guides: !guides })}
        >
          {guides ? <icons.EyeIcon /> : <icons.EyeSlashIcon />}
        </button>
        <button title="Alejar" aria-label="Alejar" disabled={zoom <= 1} onClick={() => change_zoom(-0.4)}>
          <icons.MagnifyingGlassMinusIcon />
        </button>
        <button
          title="Acercar"
          aria-label="Acercar"
          disabled={zoom >= max_zoom}
          onClick={() => change_zoom(0.4)}
        >
          <icons.MagnifyingGlassPlusIcon />
        </button>
        <span />
        <button
          title="Girar a la izquierda"
          aria-label="Girar a la izquierda"
          onClick={() => animate_to(angle - 45)}
        >
          <icons.CaretLeftIcon />
        </button>
        <button
          className="rotate"
          title="Girar al siguiente perfil"
          onClick={() => animate_to((Math.floor(angle / 90) + 1) * 90)}
        >
          <icons.ArrowsClockwiseIcon style={{ rotate: -angle + 'deg' }} />
          {rotate_label}
        </button>
        <button
          title="Girar a la derecha"
          aria-label="Girar a la derecha"
          onClick={() => animate_to(angle + 45)}
        >
          <icons.CaretRightIcon />
        </button>
        <span />
        <button
          title="Restablecer vista"
          aria-label="Restablecer vista"
          onClick={() => {
            set_zoom(initial_zoom)
            animate_to(nearest(initial_angle, angle))
          }}
        >
          <icons.ScanIcon />
        </button>
        <button
          title={expanded ? 'Salir de la vista ampliada' : 'Ampliar vista'}
          aria-label={expanded ? 'Salir de la vista ampliada' : 'Ampliar vista'}
          onClick={() => set_view({ ...view, expanded: !expanded })}
        >
          {expanded ? <icons.CornersInIcon /> : <icons.CornersOutIcon />}
        </button>
      </div>
    </section>
  )
}
