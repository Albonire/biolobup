import { useEffect as use_effect, useMemo as use_memo, useState as use_state } from 'react'
import { take_portrait } from './figure'
import { loaded_body, section } from './mesh'
import { format, geometry, models, steps, type model_id } from './protocol'

// The record sheet: the person drawn from the front with every measurement where it was taken. The
// drawing is in centimetres, y up from the plate, so each line sits at its real height.
const half = 81
const floor = -25

// Middle and half width of the body at a level, seen from the front.
function span(model: model_id, y: number, arm: boolean) {
  const data = loaded_body(model)
  const xs = data ? section(data, y, arm).map((p) => p[0]) : []
  if (!xs.length) return arm ? { at: -20, wide: 5 } : { at: 0, wide: 15 }
  const [low, high] = [Math.min(...xs), Math.max(...xs)]
  return { at: (low + high) / 2, wide: (high - low) / 2 }
}

export function sheet({ model, saved, active }: { model: model_id; saved: number[]; active: number | null }) {
  const { height } = geometry(model, 0)
  const top = height + 9
  const [still, set_still] = use_state('')
  use_effect(() => {
    // After the dialog has opened, so its entrance is not held up by the drawing.
    const timer = window.setTimeout(() => set_still(take_portrait(model, [half, floor, top])), 60)
    return () => window.clearTimeout(timer)
  }, [model, top])
  const marks = use_memo(() => {
    const at = (index: number) => geometry(model, index).target
    return { waist: { y: at(3), ...span(model, at(3), false) }, hip: { y: at(4), ...span(model, at(4), false) }, arm: { y: at(5), ...span(model, at(5), true) } }
  }, [model])
  const { waist, hip, arm } = marks
  // Ends of the leader lines, clear of the arms and hands of either model.
  const left = arm.at - arm.wide - 9
  const right = Math.max(33, 14 - arm.at)
  const line = 72

  // Name above, value below, beside the end of a leader line.
  const label = (index: number, x: number, y: number, anchor: 'start' | 'end' | 'middle') => (
    <text x={x} y={-y} textAnchor={anchor}>
      <tspan className="name">{steps[index].name}</tspan>
      <tspan className="value" x={x} dy="6.6">
        {saved.includes(index) ? format(models[model].values[index]) + ' ' + steps[index].unit : 'pendiente'}
      </tspan>
    </text>
  )
  // The front half of a tape round the body.
  const loop = ({ at, wide, y }: { at: number; wide: number; y: number }, drop: number) =>
    `M${at - wide - 0.6} ${-y} A${wide + 0.6} ${drop} 0 0 0 ${at + wide + 0.6} ${-y}`
  const group = (index: number, children: React.ReactNode) => (
    <g
      className={'mark' + (saved.includes(index) ? ' taken' : '') + (active === index ? ' active' : '')}
      style={{ '--order': index } as React.CSSProperties}
    >
      {children}
    </g>
  )
  return (
    <svg
      className="sheet"
      viewBox={[-half, -top, 2 * half, top - floor].join(' ')}
      role="img"
      aria-label={
        models[model].name + ' de frente con las medidas señaladas: ' +
        steps.map((step, i) => step.name + ' ' + (saved.includes(i) ? format(models[model].values[i]) + ' ' + step.unit : 'pendiente')).join(', ')
      }
    >
      {still && <image href={still} x={-half} y={-top} width={2 * half} height={top - floor} />}
      {group(
        0,
        <>
          <path pathLength="1" className="thin" d={`M6 ${-height} H${line} M43 0 H${line}`} />
          <path pathLength="1" d={`M${line} ${-height} V0 M${line - 2.4} ${-height} H${line + 2.4} M${line - 2.4} 0 H${line + 2.4}`} />
          {label(0, line - 3.5, height - 6.5, 'end')}
        </>,
      )}
      {group(1, label(1, 0, -14.5, 'middle'))}
      {group(
        2,
        <>
          {/* Hollow and dashed: the fold is taken at the back of the arm. */}
          <path pathLength="1" className="thin" d={`M${arm.at - 1.4} ${-arm.y - 3} L${left + 5} ${-arm.y - 19} H${left}`} />
          <circle className="behind" cx={arm.at} cy={-arm.y - 1.6} r="1.9" />
          {label(2, left - 2, arm.y + 19.8, 'end')}
        </>,
      )}
      {group(
        3,
        <>
          <path pathLength="1" d={loop(waist, 2.6)} />
          <path pathLength="1" className="thin" d={`M${waist.at + waist.wide + 0.6} ${-waist.y} H${right}`} />
          {label(3, right + 1.5, waist.y + 0.8, 'start')}
        </>,
      )}
      {group(
        4,
        <>
          <path pathLength="1" d={loop(hip, 3)} />
          <path pathLength="1" className="thin" d={`M${hip.at + hip.wide + 0.6} ${-hip.y} H${right}`} />
          {label(4, right + 1.5, hip.y + 0.8, 'start')}
        </>,
      )}
      {group(
        5,
        <>
          <path pathLength="1" d={loop(arm, 1.2)} />
          <path pathLength="1" className="thin" d={`M${arm.at - arm.wide - 0.6} ${-arm.y} H${left}`} />
          {label(5, left - 2, arm.y + 0.8, 'end')}
        </>,
      )}
    </svg>
  )
}
