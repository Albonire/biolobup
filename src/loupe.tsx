import type { ReactNode } from 'react'
import { dial_range, format } from './protocol'

// Magnified views of each instrument, as the examiner reads it: at eye level, close up, to the
// nearest graduation. They share one frame: a round lens and a caption with the value.

const ticks = Array.from({ length: dial_range * 5 }, (_, i) => i)
const figures = Array.from({ length: dial_range / 5 }, (_, i) => i * 5)

function frame(name: string, label: string, caption: string, value: string, settled: boolean, art: ReactNode) {
  return (
    <figure className={'loupe ' + name + (settled ? ' settled' : '')} aria-label={label + ': ' + value}>
      {art}
      <figcaption>
        <span>{caption}</span>
        <b>{value}</b>
      </figcaption>
    </figure>
  )
}

// Caliper dial: one turn of the needle is 40 mm, a line every 0.2 mm.
export function loupe({ reading, settled }: { reading: number; settled: boolean }) {
  const turn = (reading / dial_range) * 360
  return frame(
    'dial',
    'Esfera del plicómetro',
    settled ? 'Lectura estable' : 'La aguja se asienta…',
    format(reading) + ' mm',
    settled,
    <svg viewBox="-100 -100 200 200" aria-hidden="true">
      <circle r="97" className="bezel" />
      <circle r="88" className="face" />
      {ticks.map((i) => {
        const major = i % 25 === 0
        const mid = i % 5 === 0
        return (
          <line
            key={i}
            y1={-86}
            y2={major ? -70 : mid ? -75 : -80.5}
            className={major ? 'major' : mid ? 'mid' : ''}
            transform={'rotate(' + (i / (dial_range * 5)) * 360 + ')'}
          />
        )
      })}
      {figures.map((mm) => {
        const a = (mm / dial_range) * Math.PI * 2
        return (
          <text key={mm} x={Math.sin(a) * 56} y={-Math.cos(a) * 56}>
            {mm}
          </text>
        )
      })}
      <text y="-28" className="unit">
        mm
      </text>
      <g className="needle" style={{ transform: 'rotate(' + turn + 'deg)' }}>
        <path d="M-1.6 18 L-0.8 -84 L0.8 -84 L1.6 18 Z" />
        <circle r="5.5" />
      </g>
    </svg>,
  )
}

// Graduations of a centimetre scale around `reading`, one unit per `step` of the lens (1 mm = 6).
function graduations(reading: number, around = 16) {
  const centre = Math.round(reading * 10)
  return Array.from({ length: around * 2 + 1 }, (_, i) => {
    const mm = centre - around + i
    return { mm, at: (mm - reading * 10) * 6, cm: mm % 10 === 0, half: mm % 5 === 0 }
  })
}

// Figures fade out before the rim of the lens cuts them.
const clear = (at: number, from: number, to: number) => Math.min(1, Math.max(0, (to - Math.abs(at)) / (to - from)))

function lens(clip: string, children: ReactNode) {
  return (
    <svg viewBox="-100 -100 200 200" aria-hidden="true">
      <defs>
        <clipPath id={clip}>
          <circle r="88" />
        </clipPath>
      </defs>
      <circle r="97" className="bezel" />
      <circle r="88" className="face" />
      <g clipPath={'url(#' + clip + ')'}>{children}</g>
      <circle r="88" className="glass" />
    </svg>
  )
}

// Tape crossing: the zero end lies over the graduated end, and the reading is where they meet.
// These render as plain functions inside the stage, so they take no hooks; one lens of a kind is shown
// at a time, so its clip path can have a fixed id.
export function tape_loupe({ reading, settled, caption }: { reading: number; settled: boolean; caption: string }) {
  const clip = 'lens_tape'
  return frame(
    'tape',
    'Cruce de la cinta métrica',
    settled ? 'Lectura estable' : caption,
    format(reading) + ' cm',
    settled,
    lens(
      clip,
      <>
        <rect x="-100" y="-30" width="200" height="60" className="ribbon" />
        <rect x="-100" y="-30" width="200" height="2.6" className="edge" />
        <rect x="-100" y="27.4" width="200" height="2.6" className="edge" />
        {graduations(reading).map(({ mm, at, cm, half }) => (
          <g key={mm} transform={'translate(' + at + ' 0)'}>
            <line y1={-28} y2={cm ? 2 : half ? -10 : -18} className={cm ? 'major' : half ? 'mid' : ''} />
            {cm && (
              <text y="17" opacity={clear(at, 60, 74)}>
                {mm / 10}
              </text>
            )}
          </g>
        ))}
        {/* The zero end, with its blue tab, overlaps from the left. */}
        <g className="overlap">
          <rect x="-104" y="-38" width="104" height="76" rx="2" />
          <rect x="-24" y="-38" width="24" height="76" className="tab" />
        </g>
        <line x1="0" x2="0" y1="-46" y2="46" className="index" />
      </>,
    ),
  )
}

// Stadiometer: the lower face of the head piece against the vertical scale.
export function rule_loupe({ reading, settled, caption }: { reading: number; settled: boolean; caption: string }) {
  const clip = 'lens_rule'
  return frame(
    'rule',
    'Escala del tallímetro',
    settled ? 'Inspiración máxima' : caption,
    format(reading) + ' cm',
    settled,
    lens(
      clip,
      <>
        <rect x="-100" y="-100" width="88" height="200" className="ribbon" />
        <rect x="-14" y="-100" width="3" height="200" className="edge" />
        {graduations(reading).map(({ mm, at, cm, half }) => (
          <g key={mm} transform={'translate(0 ' + -at + ')'}>
            <line x1={-12} x2={cm ? -44 : half ? -33 : -24} className={cm ? 'major' : half ? 'mid' : ''} />
            {cm && (
              <text x="-61" opacity={clear(at, 42, 54)}>
                {mm / 10}
              </text>
            )}
          </g>
        ))}
        <g className="headboard">
          <rect x="-11" y="-110" width="120" height="110" />
          <rect x="-11" y="-4" width="120" height="4" className="face_edge" />
        </g>
        {/* Short of the figures, so the line never strikes through one. */}
        <line x1="-45" x2="100" y1="0" y2="0" className="index" />
      </>,
    ),
  )
}

// Scale display, with the zero and stability annunciators of a digital floor scale.
// While the person shifts their weight, a bar shows how far it is off centre (`balance`, -45 to 45).
export function display_loupe({
  reading,
  settled,
  caption,
  balance,
}: {
  reading: number
  settled: boolean
  caption: string
  balance: number | null
}) {
  return frame(
    'display',
    'Pantalla de la báscula',
    settled ? 'Lectura estable' : caption,
    format(reading) + ' kg',
    settled,
    <svg viewBox="-100 -62 200 124" aria-hidden="true">
      <rect x="-97" y="-59" width="194" height="118" rx="16" className="bezel" />
      <rect x="-84" y="-45" width="168" height="84" rx="6" className="lcd" />
      <text x="54" y="9" className="digits">
        {format(reading)}
      </text>
      <text x="76" y="9" className="unit">
        kg
      </text>
      <text x="-74" y="-31" className="flag on">
        CERO
      </text>
      {balance !== null && (
        <g className="balance">
          <rect x="-50" y="26.5" width="100" height="3" rx="1.5" />
          <rect x="-8" y="24" width="16" height="8" rx="2" className="centre" />
          <rect x={-2.5 + balance} y="21.5" width="5" height="13" rx="1.5" className={'dot' + (balance === 0 ? ' on' : '')} />
        </g>
      )}
      {balance === null && (
        <text x="-74" y="30" className={'flag' + (settled ? ' on' : '')}>
          ESTABLE
        </text>
      )}
    </svg>,
  )
}
