import { useEffect as use_effect, useState as use_state, type CSSProperties } from 'react'
import * as icons from '@phosphor-icons/react'
import {
  geometry,
  models,
  steps,
  place,
  format,
  check_position,
  tension_label,
  center_balance,
  caliper_start,
  caliper_aligned,
  caliper_approach,
  caliper_needle,
  caliper_open,
  grip_start,
  grip_target,
  place_grip,
  ready_phase,
  wait_phases,
  wait_time,
  inhale_rise,
  substeps,
  current_substep,
  type dock,
  type model_id,
} from './protocol'
import { circumference, fetch_body, section, watch_download, type mesh_data } from './mesh'
import * as scene from './stage'
import * as figures from './readout'

export function diagram({ index, model }: { index: number; model: model_id }) {
  const woman = model === 'woman' && index === 0
  return (
    <div
      className="diagram"
      style={{
        backgroundImage: woman ? 'url(/head.webp)' : 'url(/guide.webp)',
        backgroundSize: woman ? '101% auto' : '202% auto',
        backgroundPosition: woman
          ? 'center'
          : (index % 2 ? '100%' : '0%') + ' ' + Math.floor(index / 2) * 50 + '%',
      }}
      role="img"
      aria-label={'Ejemplo de colocación del instrumento para ' + steps[index].name.toLowerCase()}
    />
  )
}

type guide_props = scene.view_controls & {
  model: model_id
  index: number
  save: () => void
  show_detail: () => void
  sound: (success: boolean) => void
  complete: boolean
}

export function simulation({
  model,
  index,
  save,
  show_detail,
  sound,
  complete,
  view,
  set_view,
}: guide_props) {
  const step = steps[index]
  const { start, target } = geometry(model, index)
  const value = models[model].values[index]
  const [position, set_position] = use_state(start)
  const [tension, set_tension] = use_state(15)
  const [phase, set_phase] = use_state(0)
  const [progress, set_progress] = use_state(0)
  const [error, set_error] = use_state('')
  const [boarding, set_boarding] = use_state(true)
  const [balance, set_balance] = use_state(-32)
  const [data, set_data] = use_state<mesh_data>()
  const [pitch, set_pitch] = use_state(index === 0 ? 9 : 0)
  const [posture, set_posture] = use_state(false)
  const [dock, set_dock] = use_state<dock>(caliper_start)
  const [grip, set_grip] = use_state(grip_start)
  const align = (next: number) => {
    set_error('')
    set_pitch(next)
    if (next === 0 && pitch !== 0) sound(true)
  }
  const weight = index === 1
  const fold = index === 2
  const tape = index >= 3
  const stature = index === 0
  // Phases that run on their own: the deep breath, the scale settling, the needle creeping, the
  // palpation of the flank, the expiration and the check that the tape is level all round.
  const timing = wait_phases[index].includes(phase)
  const waist = index === 3
  const hip = index === 4
  // At the waist the landmarks are palpated before the tape goes round.
  const palpating = waist && phase < 2
  const pinching = fold && phase === 1
  const issue =
    palpating || (stature && phase > 0)
      ? ''
      : weight && phase === 1 && balance !== 0
      ? 'Arrastra el torso hasta centrar el indicador de la báscula.'
      : fold && phase === 1 && grip !== grip_target
        ? 'Toma el pliegue unos 2 cm por encima de la marca: ' +
          (grip > grip_target ? 'baja' : 'sube') +
          ' la mano hasta la línea de 2 cm.'
        : fold && phase === 2 && !caliper_aligned(dock)
          ? 'Las mordazas aún no están sobre la marca. Acerca el plicómetro hasta centrarlas.'
          : check_position(model, index, position, tension)
  const ready = !posture && pitch === 0 && !issue && phase === ready_phase[index]
  const substep = current_substep(model, index, { phase, position, tension, pitch, posture, boarding })
  use_effect(() => {
    if (!tape) return
    let live = true
    const load = () =>
      fetch_body(model)
        .then((body) => live && set_data(body))
        .catch(() => live && set_data(undefined))
    load()
    // A retry from the viewport can finish the download after a failure here.
    const stop = watch_download((loaded, share) => {
      if (loaded === model && share === 1) load()
    })
    return () => {
      live = false
      stop()
    }
  }, [tape, model])
  use_effect(() => {
    if (!weight || phase !== 1) return
    // The examiner presses CERO first, then the person steps on.
    const timeout = window.setTimeout(() => set_boarding(false), 1750)
    return () => window.clearTimeout(timeout)
  }, [weight, phase])
  // Share of the deep breath (stature) or of the expiration (waist) completed.
  const ease = (t: number) => t * t * (3 - 2 * t)
  const exhaled = waist ? (phase === 3 ? progress : phase > 3 ? 1 : 0) : 0
  let reading =
    index === 0
      ? ready
        ? value
        : position + (phase === 1 ? inhale_rise * ease(progress) : 0)
      : ready
        ? value
        : weight && phase === 1
          ? boarding
            ? 0
            : value * (1 - 0.044 - Math.abs(balance) * 0.001)
          : null
  if (tape && data && !ready) {
    const slack = tension < 42 ? (42 - tension) * 0.16 : tension > 58 ? (58 - tension) * 0.065 : 0
    const offset =
      circumference(section(data, position, index === 5)) -
      circumference(section(data, target, index === 5))
    reading = value + offset + slack + (waist ? 1.6 * (1 - exhaled) : 0)
  }
  if (palpating) reading = null
  if (timing && (weight || fold)) {
    const settling = Math.exp(-progress * 5)
    reading = weight
      ? value * (1 - 0.044 * settling * Math.cos(progress * 12))
      : caliper_needle(value, caliper_open, progress)
  }
  let instruction = step.instruction
  let label = 'Registrar medida'
  if (stature && !ready && pitch === 0 && !posture) label = phase === 1 ? 'Inspirando…' : 'Pedir inspiración'
  if (stature && phase === 0 && pitch === 0 && !posture && position === target)
    instruction =
      'El tope descansa sobre la coronilla. Pide que se estire, inspire hondo y mantenga el aire.'
  if (stature && phase === 1)
    instruction = 'La inspiración endereza la columna: el tope sube un poco. Mantén la escala a la altura de los ojos.'
  if (index === 0 && (pitch !== 0 || posture)) {
    instruction = posture
      ? 'Arrastra el mentón o el punto azul para nivelar el oído y el borde inferior de la órbita.'
      : 'Toca la cabeza para alinear la mirada. Después, baja el tope azul hasta la coronilla.'
    if (pitch === 0)
      instruction = 'El oído y el borde inferior de la órbita están al mismo nivel. Confirma la postura.'
    label = posture ? 'Confirmar postura' : 'Alinear cabeza'
  }
  if (weight && !ready) {
    label = ['Poner a cero', 'Comprobar equilibrio', 'Estabilizando…'][phase]
    if (phase === 1)
      instruction =
        balance === 0
          ? 'El peso está repartido entre los dos pies. Comprueba la lectura.'
          : 'Arrastra el torso hacia ' +
            (balance < 0 ? 'la derecha' : 'la izquierda') +
            ' hasta centrar el indicador.'
    if (timing) instruction = 'Mantén al modelo inmóvil mientras se estabiliza la lectura de la báscula.'
  }
  if (fold && !ready) {
    label = ['Marcar punto medio', 'Pellizcar el pliegue', 'Soltar el mango', 'Midiendo…'][phase]
    if (phase === 0 && position === target)
      instruction = 'El lápiz está en el punto medio. Marca una cruz en la piel para guiar el pliegue.'
    if (phase === 1)
      instruction =
        grip === grip_target
          ? 'Pulgar e índice están 2 cm por encima de la marca. Pellizca la piel y sepárala del músculo.'
          : 'Arrastra la mano hasta la línea de 2 cm por encima de la cruz.'
    if (phase === 2) {
      instruction = caliper_aligned(dock)
        ? 'Las mordazas abarcan el pliegue sobre la cruz. Suelta el mango sin soltar el pliegue.'
        : 'Arrastra el plicómetro abierto hasta la cruz o usa «Acercar». Las mordazas van perpendiculares al pliegue.'
      if (!caliper_aligned(dock)) label = 'Aplicar plicómetro'
    }
    if (timing) instruction = 'Sigue sujetando el pliegue. La aguja baja mientras la grasa se comprime: espera unos 3 segundos.'
  }
  if (tape && !palpating && position === target)
    instruction =
      tension < 42
        ? 'Tira de la cinta hacia la derecha hasta que toque la piel sin comprimirla.'
        : 'Afloja la cinta hacia la izquierda hasta que deje de comprimir la piel.'
  if (waist && !ready) {
    label = ['Palpar referencias', 'Palpando…', 'Iniciar espiración', 'Espirando…'][phase]
    if (phase === 0)
      instruction =
        'De pie al costado, localiza con los dedos la última costilla palpable y la parte superior de la cresta ilíaca.'
    if (phase === 1) instruction = 'Palpando el costado: última costilla, cresta ilíaca y punto medio entre ambas.'
    if (phase === 2 && position !== target)
      instruction = 'Rodea la cintura y desliza la cinta hasta la marca del punto medio, horizontal por delante y por detrás.'
    if (phase >= 2 && !issue)
      instruction = timing
        ? 'Tras unas respiraciones normales, la persona suelta el aire. Lee al final de la espiración.'
        : 'Pide que respire con normalidad y toca la cinta para leer al final de una espiración.'
  }
  if (hip && !ready) label = timing ? 'Comprobando…' : 'Comprobar horizontalidad'
  if (hip && !ready && !issue) {
    instruction = timing
      ? 'Rodea a la persona con la mirada: la cinta debe quedar paralela al suelo en todo el contorno.'
      : 'Antes de leer, comprueba que la cinta esté horizontal alrededor de todo el cuerpo.'
  }
  if (ready)
    instruction = [
      'Lectura en inspiración máxima. Lee la escala a la altura del tope, con los ojos al mismo nivel, y regístrala.',
      'La lectura se ha estabilizado. Ya puedes registrar el peso.',
      'La aguja se ha estabilizado. Lee la esfera de frente, sin paralaje, y registra el espesor al 0,1 mm.',
      'La espiración terminó. Lee en el cruce de la cinta, sin comprimir la piel, y registra al 0,1 cm.',
      'La cinta está horizontal en la parte más prominente de los glúteos. Registra la circunferencia.',
      'La cinta está en el punto medio del brazo relajado. Registra la circunferencia.',
    ][index]
  use_effect(() => {
    if (!timing) return
    const start_time = performance.now()
    const duration = wait_time(index, phase)
    set_progress(0)
    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - start_time) / duration
      set_progress(Math.min(1, elapsed))
      if (elapsed >= 1) set_phase(phase + 1)
    }, 40)
    return () => window.clearInterval(timer)
  }, [timing, index, phase])
  const shift = (next: number) => {
    set_error('')
    if (next === 0 && balance !== 0) sound(true)
    set_balance(next)
  }
  const place_caliper = (next: dock) => {
    if (phase !== 2) return
    set_error('')
    if (caliper_aligned(next) && !caliper_aligned(dock)) sound(true)
    set_dock(next)
  }
  const move_grip = (next: number) => {
    if (phase !== 1) return
    set_error('')
    if (next === grip_target && grip !== grip_target) sound(true)
    set_grip(next)
  }
  // Moving the instrument after a check undoes it: breathe out again, check the level again.
  function restart_breath() {
    const back = waist ? Math.min(phase, 2) : hip || stature ? 0 : phase
    if (back !== phase) {
      set_phase(back)
      set_progress(0)
    }
  }
  const tighten = (next: number) => {
    if (timing || palpating) return
    if (next !== tension) restart_breath()
    if (position === target && next >= 42 && next <= 58 && (tension < 42 || tension > 58)) sound(true)
    set_error('')
    set_tension(next)
  }
  const move = (next: number) => {
    if (timing || palpating) return
    if (next !== position) restart_breath()
    set_error('')
    set_position(next)
    if (next === target && position !== target) sound(true)
  }
  const action = () => {
    if (timing) return
    if (index === 0 && (posture || pitch !== 0)) {
      if (posture && pitch !== 0) {
        set_error(
          pitch > 0
            ? 'Baja un poco el mentón para nivelar la mirada.'
            : 'Sube un poco el mentón para nivelar la mirada.',
        )
        sound(false)
      } else {
        set_error('')
        set_posture(!posture)
      }
      return
    }
    if (issue) {
      set_error(issue)
      sound(false)
    } else if (!ready) {
      set_phase(phase + 1)
      sound(true)
    } else {
      sound(true)
      save()
    }
  }
  const adjust = (delta: number) =>
    posture
      ? align(Math.max(-15, Math.min(15, pitch + delta)))
      : move(
          place(
            model,
            index,
            position + delta,
            Math.abs(position + delta - target) < Math.abs(position - target),
          ),
        )
  return (
    <>
      <scene.stage
        {...{
          timing,
          ready,
          boarding,
          index,
          view,
          set_view,
          model,
          phase,
          position,
          tension,
          reading,
          move,
          action,
          progress,
          dock,
          place_caliper,
          grip,
          move_grip,
          tighten,
          balance,
          shift,
          pitch,
          posture,
          align,
        }}
      />
      <article className="card guide">
        <div className="step_row">
          <strong>{step.tool}</strong>
          <button className="details" onClick={show_detail}>
            <icons.BookOpenIcon size={17} />
            Ver técnica
          </button>
        </div>
        <h1>{step.title}</h1>
        <ol className="substeps" aria-label={'Pasos de ' + step.name.toLowerCase()}>
          {substeps[index].map((name, i, all) => (
            <li
              key={name}
              className={i < substep || (ready && i === all.length - 1) ? 'done' : i === substep ? (timing ? 'current timed' : 'current') : ''}
              style={timing && i === substep ? ({ '--share': progress } as CSSProperties) : undefined}
              aria-current={i === substep ? 'step' : undefined}
            >
              <span>{name}</span>
            </li>
          ))}
        </ol>
        <button
          className="illustration"
          onClick={show_detail}
          aria-label="Ampliar ilustración y ver técnica"
        >
          {diagram({ index, model })}
          <span>
            <icons.ArrowsOutSimpleIcon size={16} />
          </span>
        </button>
        <p className={'instruction' + (error ? ' error' : '')} aria-live="polite">
          <span key={error || instruction}>{error || instruction}</span>
        </p>
        {weight && phase === 1 && (
          <label className="tension balance">
            Equilibrio{' '}
            <b>{balance === 0 ? 'Centrado' : balance > 0 ? 'Hacia la derecha' : 'Hacia la izquierda'}</b>
            <input
              type="range"
              aria-label="Centrar modelo"
              min="-45"
              max="45"
              value={balance}
              onChange={(e) => shift(center_balance(e.target.valueAsNumber))}
            />
          </label>
        )}
        {tape && !palpating && (
          <label className="tension">
            Tensión <b>{tension_label(tension)}</b>
            <input
              type="range"
              aria-label="Tensión"
              value={tension}
              disabled={timing}
              onChange={(event) => tighten(event.target.valueAsNumber)}
            />
          </label>
        )}
        <div className={'measurement' + (ready ? ' valid' : '')}>
          <div>
            <span>{posture ? 'Inclinación' : pinching ? 'Pellizco sobre la cruz' : 'Lectura'}</span>
            <div className="digits">
              <figures.readout
                value={posture ? pitch + '°' : pinching ? format(grip) : reading === null ? '--,-' : format(reading)}
              />{' '}
              {!posture && <small>{pinching ? 'cm' : step.unit}</small>}
            </div>
          </div>
          {ready && <icons.CheckCircleIcon size={28} weight="fill" />}
          {fold && phase === 1 && (
            <div className="adjust">
              <button aria-label="Bajar la mano" onClick={() => move_grip(place_grip(grip - 1))}>
                <icons.MinusIcon />
              </button>
              <button aria-label="Subir la mano" onClick={() => move_grip(place_grip(grip + 1))}>
                <icons.PlusIcon />
              </button>
            </div>
          )}
          {fold && phase === 2 && (
            <div className="adjust">
              <button
                className="approach"
                aria-label="Acercar el plicómetro a la marca"
                disabled={caliper_aligned(dock)}
                onClick={() => place_caliper(caliper_approach(dock))}
              >
                <icons.ArrowsInSimpleIcon />
                Acercar
              </button>
            </div>
          )}
          {!ready && !timing && (stature || fold ? phase === 0 : tape && !palpating) && (
            <div className="adjust">
              <button
                aria-label={posture ? 'Bajar mentón' : 'Bajar instrumento'}
                onClick={() => adjust(-1)}
              >
                <icons.MinusIcon />
              </button>
              <button aria-label={posture ? 'Subir mentón' : 'Subir instrumento'} onClick={() => adjust(1)}>
                <icons.PlusIcon />
              </button>
            </div>
          )}
        </div>
        <button className={'primary' + (ready ? ' done' : '')} onClick={action} disabled={timing} aria-busy={timing}>
          {timing && <span style={{ width: progress * 100 + '%' }} />}
          {ready && complete ? 'Finalizar sesión' : label}
          {timing ? <icons.ClockIcon /> : <icons.ArrowRightIcon weight="bold" />}
        </button>
      </article>
    </>
  )
}
