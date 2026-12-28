import {
  createElement as create_element,
  useEffect as use_effect,
  useRef as use_ref,
  useState as use_state,
} from 'react'
import { createRoot as create_root } from 'react-dom/client'
import * as icons from '@phosphor-icons/react'
import '@fontsource-variable/manrope'
import { models, steps, format, type model_id } from './protocol'
import * as guide from './guide'
import * as record from './sheet'
import './style.css'
import './stage.css'

type records = Record<model_id, number[]>
type panel = 'help' | 'record' | 'reset' | 'detail' | 'finish' | 'menu'
const storage_key = 'biolo_bup_progress_v1'
// Progress saved before the app was renamed.
const legacy_key = 'antro_lab_progress_v1'
const load_records = (): records => {
  try {
    const data = JSON.parse(localStorage.getItem(storage_key) ?? localStorage.getItem(legacy_key) ?? 'null')
    if (
      data &&
      [data.man, data.woman].every(
        (entry) =>
          Array.isArray(entry) &&
          entry.every((i) => Number.isInteger(i) && steps[i]) &&
          new Set(entry).size === entry.length,
      )
    )
      return data
  } catch {
    /* Private browsing may restrict local storage. */
  }
  return { woman: [], man: [] }
}
// Practice indices from the recorded values. They are arithmetic only; the app gives no clinical reading.
function indices(model: model_id, saved: number[]) {
  const [height, weight, , waist, hip] = models[model].values
  const has = (...need: number[]) => need.every((i) => saved.includes(i))
  const rows: { name: string; value: number; unit: string; formula: string; digits: number }[] = []
  if (has(0, 1))
    rows.push({ name: 'IMC', value: weight / (height / 100) ** 2, unit: 'kg/m²', formula: 'peso ÷ estatura² en metros', digits: 1 })
  if (has(3, 4))
    rows.push({ name: 'Cintura / cadera', value: waist / hip, unit: '', formula: 'cintura ÷ cadera', digits: 2 })
  if (has(0, 3))
    rows.push({ name: 'Cintura / estatura', value: waist / height, unit: '', formula: 'cintura ÷ estatura', digits: 2 })
  return rows
}
const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',')

function download(model: model_id, saved: number[]) {
  const lines = ['Modelo;Medición;Valor;Unidad']
  steps.forEach((step, i) => {
    if (saved.includes(i))
      lines.push([models[model].name, step.name, format(models[model].values[i]), step.unit].join(';'))
  })
  for (const row of indices(model, saved))
    lines.push([models[model].name, row.name + ' (calculado)', decimal(row.value, row.digits), row.unit].join(';'))
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
  )
  link.download = 'biolo-bup_antropometria_' + models[model].name.toLowerCase() + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function pending(saved: number[], after = -1) {
  const next = steps.findIndex((_, i) => i > after && !saved.includes(i))
  return next < 0
    ? Math.max(
        0,
        steps.findIndex((_, i) => !saved.includes(i)),
      )
    : next
}

function app() {
  const [history, set_history] = use_state(load_records)
  const [model, set_model] = use_state<model_id>('woman')
  const saved = history[model]
  const [index, set_index] = use_state(() => pending(saved))
  const [version, set_version] = use_state(0)
  const [open, set_open] = use_state<panel | null>(null)
  const [view, set_view] = use_state({ expanded: false, paused: false, guides: true })
  const [audio, set_audio] = use_state(true)
  const [persistent, set_persistent] = use_state(true)
  // Measurement pointed at in the record, to pick it out in the drawing.
  const [pointed, set_pointed] = use_state<number | null>(null)
  const [notice, set_notice] = use_state<{ text: string; key: number; kind?: 'info' } | null>(null)
  use_effect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => set_notice(null), 2600)
    return () => window.clearTimeout(timer)
  }, [notice])
  const context = use_ref<AudioContext | null>(null)
  const dialog = use_ref<HTMLDialogElement>(null)
  const sound = (success: boolean, enabled = audio) => {
    // A short tap on phones that support it, a softer double buzz for corrections.
    if (enabled) navigator.vibrate?.(success ? 12 : [24, 50, 24])
    if (!enabled || !window.AudioContext) return
    context.current ??= new AudioContext()
    const ctx = context.current
    const note = ctx.createOscillator()
    const volume = ctx.createGain()
    note.frequency.value = success ? 670 : 265
    volume.gain.setValueAtTime(0.05, ctx.currentTime)
    volume.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25)
    note.connect(volume).connect(ctx.destination)
    note.start()
    note.stop(ctx.currentTime + 0.26)
  }
  use_effect(() => {
    try {
      localStorage.setItem(storage_key, JSON.stringify(history))
      localStorage.removeItem(legacy_key)
    } catch {
      set_persistent(false)
    }
  }, [history])
  use_effect(() => {
    if (open) dialog.current?.showModal()
    else dialog.current?.close()
  }, [open])
  const select = (next: model_id) => {
    if (model !== next) {
      set_model(next)
      set_index(pending(history[next]))
    }
    set_open(null)
  }
  // The reading travels from the panel to its place in the list, or to the record button on a small screen.
  const fly = (text: string, i: number) => {
    const from = document.querySelector('.digits')?.getBoundingClientRect()
    const places = [document.querySelectorAll('aside .sequence > button > span:first-child')[i], document.querySelector('.summary svg')]
    const to = places.map((place) => place?.getBoundingClientRect()).find((box) => box && box.width > 0)
    if (!from || !to || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const ticket = document.createElement('div')
    ticket.className = 'ticket'
    ticket.setAttribute('aria-hidden', 'true')
    ticket.textContent = text
    document.body.append(ticket)
    const box = ticket.getBoundingClientRect()
    const start = [from.left, from.top + (from.height - box.height) / 2]
    const end = [to.left + (to.width - box.width) / 2, to.top + (to.height - box.height) / 2]
    const path = Array.from({ length: 13 }, (_, k) => {
      const t = k / 12
      const x = start[0] + (end[0] - start[0]) * t
      const y = Math.max(6, start[1] + (end[1] - start[1]) * t - Math.sin(Math.PI * t) * 70)
      const size = 1 - 0.62 * Math.max(0, (t - 0.55) / 0.45) ** 1.6
      return { transform: `translate(${x}px, ${y}px) scale(${size})`, opacity: t > 0.92 ? 0 : 1 }
    })
    ticket.animate(path, { duration: 780, easing: 'cubic-bezier(.45,.05,.35,1)', fill: 'both' }).finished.finally(() => ticket.remove())
  }
  const save = () => {
    fly(format(models[model].values[index]) + ' ' + steps[index].unit, index)
    const next = saved.includes(index) ? saved : [...saved, index]
    set_history({ ...history, [model]: next })
    set_notice({
      text: 'Medida registrada · ' + steps[index].name + ' ' + format(models[model].values[index]) + ' ' + steps[index].unit,
      key: Date.now(),
    })
    if (next.length === steps.length) set_open('finish')
    else set_index(pending(next, index))
  }
  const labels = {
    detail: 'Técnica de medición',
    reset: '¿Reiniciar sesión?',
    record: 'Registro de medidas',
    finish: 'Sesión completada',
    help: 'Guía de uso',
    menu: 'Sesión',
  }
  const options = (
    <div className={'options ' + model} role="group" aria-label="Modelo">
      {(['woman', 'man'] as const).map((id) => (
        <button key={id} aria-pressed={model === id} onClick={() => select(id)}>
          {id === 'woman' ? <icons.GenderFemaleIcon /> : <icons.GenderMaleIcon />}
          {models[id].name}
        </button>
      ))}
    </div>
  )
  const step_chip = (place: string) => (
    <button
      className={'mobile_menu ' + place}
      aria-label={'Paso ' + (index + 1) + ' de ' + steps.length + ': ' + steps[index].name + '. Abrir el menú de la sesión'}
      onClick={() => set_open('menu')}
    >
      <icons.ListBulletsIcon />
      <span>Paso</span> {index + 1}/{steps.length}
      <icons.CaretDownIcon />
    </button>
  )
  const navigation = (
    <nav className="sequence" aria-label="Mediciones">
      <h2>
        Mediciones <span>{saved.length} / {steps.length}</span>
      </h2>
      {steps.map((step, i) => (
        <button
          key={step.name}
          aria-current={i === index ? 'step' : undefined}
          onClick={() => {
            set_index(i)
            set_open(null)
          }}
        >
          <span className={saved.includes(i) ? 'done' : ''}>
            {saved.includes(i) ? <icons.CheckIcon aria-label="Registrado" weight="bold" /> : i + 1}
          </span>
          <b>
            {step.name}
            {saved.includes(i) && (
              <small>
                {format(models[model].values[i])} {step.unit}
              </small>
            )}
          </b>
        </button>
      ))}
      <div className="reset">
        <button onClick={() => set_open('reset')}>
          <icons.ArrowCounterClockwiseIcon size={17} />
          Reiniciar sesión
        </button>
      </div>
    </nav>
  )

  return (
    <>
      <header>
        <div className="brand">
          <img src="/logo.svg" alt="" />
          Biolo-b<span>UP</span>
        </div>
        {step_chip('in_header')}
        {options}
        <div className="actions">
          <button
            className="icon_button"
            onClick={() => {
              sound(true, !audio)
              set_audio(!audio)
            }}
            title={audio ? 'Silenciar' : 'Activar sonido'}
            aria-label={audio ? 'Silenciar' : 'Activar sonido'}
          >
            {audio ? <icons.SpeakerHighIcon /> : <icons.SpeakerSlashIcon />}
          </button>
          <button className="icon_button" aria-label="Ayuda" title="Ayuda" onClick={() => set_open('help')}>
            <icons.QuestionIcon />
          </button>
          <span />
          <button className="summary" aria-label={'Registro de medidas, ' + saved.length + ' de ' + steps.length} onClick={() => set_open('record')}>
            <icons.ClipboardTextIcon />
            <span>Registro</span>
            {saved.length > 0 && (
              <em key={model + saved.length} aria-hidden="true">
                {saved.length}
              </em>
            )}
          </button>
        </div>
      </header>
      <main>
        <aside>{navigation}</aside>
        {step_chip('on_stage')}
        <guide.simulation
          key={model + index + '-' + version}
          {...{ index, model, save, sound, view, set_view }}
          complete={saved.length === steps.length - 1 && !saved.includes(index)}
          show_detail={() => set_open('detail')}
        />
      </main>
      <div className="toast_area" aria-live="polite">
        {notice && (
          <div className={'toast' + (notice.kind ? ' ' + notice.kind : '')} key={notice.key}>
            {notice.kind ? <icons.ArrowCounterClockwiseIcon weight="bold" /> : <icons.CheckCircleIcon weight="fill" />}
            {notice.text}
          </div>
        )}
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="dialog_title"
        onCancel={() => set_open(null)}
        onClick={(event) => {
          if (event.target === dialog.current) set_open(null)
        }}
      >
        {open && (
          <section className={'modal modal_' + open}>
            <div className="modal_heading">
              <h2 id="dialog_title">{labels[open]}</h2>
              <button className="icon_button" aria-label="Cerrar" onClick={() => set_open(null)}>
                <icons.XIcon />
              </button>
            </div>
            {open === 'menu' && (
              <>
                {options}
                {navigation}
              </>
            )}
            {open === 'detail' && (
              <>
                {guide.diagram({ index, model })}
                <h3>
                  {steps[index].name} · {steps[index].tool}
                </h3>
                <ol>
                  {steps[index].technique.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ol>
                <button className="primary" onClick={() => set_open(null)}>
                  Volver a la práctica
                </button>
              </>
            )}
            {open === 'help' && (
              <>
                <h3>Práctica guiada</h3>
                <p>
                  Antes de medir, explica el procedimiento, pide consentimiento y protege la privacidad de
                  la persona.
                </p>
                <ol>
                  <li>
                    Elige un modelo. Sigue los seis pasos o selecciona una medición. En el móvil, abre el
                    menú de pasos para cambiar de modelo.
                  </li>
                  <li>
                    Arrastra el cuerpo para girarlo o usa las flechas horizontales. Amplía con la rueda del
                    ratón o con dos dedos.
                  </li>
                  <li>
                    El botón del ojo oculta las guías. La pausa detiene los movimientos de reposo. Usa Esc
                    para salir de la vista ampliada.
                  </li>
                  <li>Abre «Ver técnica» para consultar la postura y las referencias anatómicas.</li>
                  <li>
                    La barra de subpasos del panel indica en qué punto del protocolo estás. Cuando el
                    instrumento está en su sitio, una lupa en la esquina de la escena muestra la lectura de
                    cerca.
                  </li>
                  <li>
                    Arrastra el instrumento o su control azul. También puedes usar − y + o enfocar el
                    instrumento y usar las flechas verticales. Pulsa Mayús para afinar el movimiento.
                  </li>
                  <li>
                    Desliza la cinta en vertical para colocarla y en horizontal para ajustar la tensión.
                    Registra cada medida para avanzar. En «Registro» puedes descargar los resultados del
                    modelo seleccionado.
                  </li>
                </ol>
                <p>
                  Los valores son simulados y no tienen uso diagnóstico.{' '}
                  {persistent
                    ? 'El progreso se conserva en este navegador.'
                    : 'El almacenamiento está desactivado. Descarga tu registro antes de salir.'}
                </p>
                <h3>Referencias</h3>
                <p>
                  <a
                    href="https://www.who.int/docs/default-source/ncds/ncd-surveillance/steps/part3-section5.pdf"
                    target="_blank"
                    rel="noreferrer"
                  >
                    OMS · STEPS
                  </a>{' '}
                  para estatura, peso, cintura y cadera.{' '}
                  <a
                    href="https://wwwn.cdc.gov/nchs/Data/Nhanes3/Manuals/anthro.pdf"
                    target="_blank"
                    rel="noreferrer"
                  >
                    CDC · NHANES III
                  </a>{' '}
                  para brazo y pliegue tricipital.
                </p>
              </>
            )}
            {open === 'reset' && (
              <>
                <p>
                  {saved.length
                    ? 'Se borrarán ' +
                      (saved.length === 1 ? 'la medida guardada' : 'las ' + saved.length + ' medidas guardadas') +
                      ' de este modelo (' +
                      models[model].name.toLowerCase() +
                      ') y la práctica volverá a la estatura. El registro del otro modelo se conservará.'
                    : 'No hay medidas guardadas de este modelo. La práctica volverá a empezar por la estatura.'}
                </p>
                <div className="choices">
                  <button className="secondary" onClick={() => set_open(null)}>
                    Cancelar
                  </button>
                  <button
                    className="primary danger"
                    onClick={() => {
                      set_history({ ...history, [model]: [] })
                      set_version(version + 1)
                      set_index(0)
                      set_open(null)
                      set_notice({ text: 'Sesión reiniciada · ' + models[model].name, key: Date.now(), kind: 'info' })
                    }}
                  >
                    <icons.ArrowCounterClockwiseIcon />
                    Reiniciar
                  </button>
                </div>
              </>
            )}
            {(open === 'record' || open === 'finish') && (
              <div className="ledger">
                <record.sheet {...{ model, saved }} active={pointed} />
                <div>
                  <div className="patient">
                    <icons.UserCircleIcon size={25} />
                    {models[model].name} · {saved.length} de {steps.length} medidas
                  </div>
                  <table>
                    <tbody>
                      {steps.map((step, i) => (
                        <tr
                          key={step.name}
                          className={saved.includes(i) ? 'taken' : undefined}
                          onPointerEnter={() => set_pointed(i)}
                          onPointerLeave={() => set_pointed(null)}
                        >
                          <th>{step.name}</th>
                          <td>
                            {saved.includes(i)
                              ? format(models[model].values[i]) + ' ' + step.unit
                              : 'Pendiente'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {indices(model, saved).length > 0 && (
                    <div className="indices">
                      <h3>Índices calculados</h3>
                      <dl>
                        {indices(model, saved).map((row) => (
                          <div key={row.name}>
                            <dt>
                              {row.name}
                              <small>{row.formula}</small>
                            </dt>
                            <dd>
                              {decimal(row.value, row.digits)} {row.unit}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                  <p>Datos simulados para práctica educativa. Los índices son solo aritmética, sin interpretación clínica.</p>
                  <button
                    className="primary"
                    disabled={!saved.length}
                    aria-describedby={saved.length ? undefined : 'download_hint'}
                    onClick={() => download(model, saved)}
                  >
                    <icons.DownloadSimpleIcon />
                    Descargar CSV
                  </button>
                  {!saved.length && (
                    <small className="hint" id="download_hint">
                      Registra al menos una medida para descargar el archivo.
                    </small>
                  )}
                  {open === 'finish' && (
                    <button className="another" onClick={() => select(model === 'woman' ? 'man' : 'woman')}>
                      Cambiar de modelo
                      <icons.ArrowRightIcon />
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
      </dialog>
    </>
  )
}
create_root(document.getElementById('root')!).render(create_element(app))
