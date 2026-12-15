import { dial_range, format } from './protocol'

// Magnified caliper dial, as the examiner sees it when reading at eye level to avoid parallax.
const ticks = Array.from({ length: dial_range * 5 }, (_, i) => i)
const figures = Array.from({ length: dial_range / 5 }, (_, i) => i * 5)

export function loupe({ reading, settled }: { reading: number; settled: boolean }) {
  const turn = (reading / dial_range) * 360
  return (
    <figure className={'loupe' + (settled ? ' settled' : '')} aria-label={'Esfera del plicómetro: ' + format(reading) + ' mm'}>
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
        <text y="26" className="unit">
          mm
        </text>
        <g className="needle" style={{ transform: 'rotate(' + turn + 'deg)' }}>
          <path d="M-1.6 18 L-0.8 -84 L0.8 -84 L1.6 18 Z" />
          <circle r="5.5" />
        </g>
      </svg>
      <figcaption>
        <span>{settled ? 'Lectura estable' : 'La aguja se asienta…'}</span>
        <b>{format(reading)} mm</b>
      </figcaption>
    </figure>
  )
}
