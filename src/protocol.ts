export const models = {
  woman: { name: 'Mujer', values: [165.4, 61.2, 18.6, 73.4, 98.2, 28.6] },
  man: { name: 'Hombre', values: [178.2, 76.5, 12.4, 83.6, 99.8, 32.4] },
}
export type model_id = keyof typeof models
export const steps = [
  {
    name: 'Estatura',
    title: 'Estatura',
    unit: 'cm',
    tool: 'Tallímetro',
    instruction: 'Arrastra el tope azul hacia abajo hasta que toque la parte más alta de la cabeza.',
    technique: [
      'Pide que se quite los zapatos y los accesorios que puedan interferir. Los talones deben apoyarse en la base, con las piernas rectas y los hombros relajados.',
      'Alinea la cabeza en el plano de Frankfurt. El borde inferior de la órbita y el borde superior del conducto auditivo deben estar a la misma altura.',
      'Baja el tope hasta la coronilla, comprimiendo el cabello con suavidad. Pide que se estire e inspire hondo: el tope sube un poco. Lee la escala a la altura del tope, con los ojos al mismo nivel, al 0,1 cm.',
    ],
  },
  {
    name: 'Peso',
    title: 'Peso',
    unit: 'kg',
    tool: 'Báscula digital',
    instruction: 'Toca CERO en la báscula con la plataforma vacía. El modelo subirá al terminar.',
    technique: [
      'Usa una superficie firme y plana. Comprueba que la báscula vacía marque cero.',
      'Pide a la persona que suba sin zapatos, con ropa ligera y los bolsillos vacíos.',
      'Centra ambos pies y distribuye el peso por igual. Espera a que la lectura se estabilice y registra al 0,1 kg.',
    ],
  },
  {
    name: 'Pliegue tricipital',
    title: 'Pliegue tricipital',
    unit: 'mm',
    tool: 'Plicómetro',
    instruction:
      'Mueve el marcador al punto medio entre el hombro y el codo, por detrás del brazo derecho.',
    technique: [
      'Con el codo derecho a 90°, localiza el acromion en el hombro y el olécranon en el codo. Marca la mitad de la distancia en la cara posterior. El modelo ya tiene el brazo relajado.',
      'Con el brazo suelto, toma un pliegue vertical de piel y tejido subcutáneo unos 2 cm por encima de la marca, sin incluir músculo.',
      'Aplica el plicómetro en la marca, perpendicular al pliegue. Mantén el pliegue y lee unos 3 segundos después de liberar la presión del instrumento.',
    ],
  },
  {
    name: 'Cintura',
    title: 'Cintura',
    unit: 'cm',
    tool: 'Cinta métrica',
    instruction: 'Desliza la cinta al punto medio entre la última costilla palpable y la cresta ilíaca.',
    technique: [
      'De pie al costado, localiza con los dedos la última costilla palpable y la parte superior de la cresta ilíaca. Marca el punto medio.',
      'Rodea la cintura sin comprimir la piel. Comprueba que la cinta esté horizontal por delante y por detrás.',
      'Con los pies juntos y los brazos relajados, pide unas respiraciones normales y lee al final de una espiración normal, al 0,1 cm.',
    ],
  },
  {
    name: 'Cadera',
    title: 'Cadera',
    unit: 'cm',
    tool: 'Cinta métrica',
    instruction: 'Desliza la cinta hasta la parte más prominente de los glúteos y mantenla horizontal.',
    technique: [
      'Pide a la persona que junte los pies y relaje los brazos a los lados del cuerpo.',
      'Rodea la cadera a la altura del perímetro máximo de los glúteos. Evita la ropa gruesa.',
      'Comprueba que la cinta quede horizontal en todo el contorno y en contacto con el cuerpo, sin comprimir. Lee al 0,1 cm.',
    ],
  },
  {
    name: 'Brazo',
    title: 'Brazo',
    unit: 'cm',
    tool: 'Cinta métrica',
    instruction: 'Coloca la cinta en el punto medio del brazo derecho, entre el hombro y el codo.',
    technique: [
      'Utiliza la marca del pliegue tricipital, a mitad de camino entre el acromion y el olécranon.',
      'Deja el brazo derecho relajado a un lado del cuerpo, sin flexionar el músculo.',
      'Rodea el brazo perpendicularmente a su eje. La cinta debe tocar la piel sin dejar una hendidura.',
    ],
  },
]

// What the learner does in each measurement, in order. The skinfold keeps its five-step procedure.
export const substeps = [
  ['Frankfurt', 'Tope', 'Inspirar', 'Leer'],
  ['Cero', 'Subir', 'Centrar', 'Esperar', 'Leer'],
  ['Marcar', 'Pellizcar', 'Aplicar', 'Esperar', 'Leer'],
  ['Palpar', 'Rodear', 'Tensar', 'Espirar', 'Leer'],
  ['Rodear', 'Tensar', 'Nivelar', 'Leer'],
  ['Marca', 'Rodear', 'Tensar', 'Leer'],
]
// Phase at which each reading is ready, the phases that run on their own, and how long those take.
export const ready_phase = [2, 3, 4, 4, 2, 0]
export const wait_phases = [[1], [2], [3], [1, 3], [1], []]
export function wait_time(index: number, phase: number) {
  return { '0:1': 2600, '1:2': 1700, '2:3': 3000, '3:1': 3400, '3:3': 3000, '4:1': 3000 }[index + ':' + phase] ?? 1000
}

// A deep breath straightens the spine and lifts the head piece slightly (NHANES 2007, section 3.4.4):
// the head piece first rests on the crown this much below the stature recorded at full inspiration.
export const inhale_rise = 0.3

// The last palpable rib and the top of the iliac crest, at the side, either side of the waist mark.
export const flank_span = 5.5

export type substep_state = {
  phase: number
  position: number
  tension: number
  pitch: number
  posture: boolean
  boarding: boolean
}
// Index of the substep in progress; every earlier one is done.
export function current_substep(model: model_id, index: number, s: substep_state) {
  const { target } = geometry(model, index)
  const placed = s.position === target
  const taut = s.tension >= 42 && s.tension <= 58
  if (index === 0) return s.pitch !== 0 || s.posture ? 0 : s.phase === 2 ? 3 : placed ? 2 : 1
  if (index === 1) return s.phase === 1 ? (s.boarding ? 1 : 2) : s.phase === 0 ? 0 : s.phase + 1
  if (index === 2) return s.phase
  if (index === 3) return s.phase < 2 ? 0 : s.phase > 2 ? s.phase : !placed ? 1 : !taut ? 2 : 3
  if (index === 4) return s.phase > 0 ? s.phase + 1 : !placed ? 0 : !taut ? 1 : 2
  return !placed ? 1 : !taut ? 2 : 3
}

export const format = (value: number) => value.toFixed(1).replace('.', ',')
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

// Positions are in centimetres above the platform. Landmarks match the posed meshes.
export function geometry(model: model_id, index: number) {
  const height = models[model].values[0]
  const arm = index === 2 || index === 5
  const levels =
    model === 'woman' ? [height, 0, 121.5, 105, 83, 121.5] : [height, 0, 131.5, 109.5, 89, 131.5]
  const target = index === 0 ? Math.round((height - inhale_rise) * 10) / 10 : levels[index]
  const reach = arm ? 10 : index === 3 ? 9 : 11
  return {
    height,
    target,
    arm,
    start: index === 0 ? 185 : index === 1 ? 0 : index === 5 ? target + 6 : target + reach - 1,
    min: index === 0 ? target : target - reach,
    max: index === 0 ? 200 : target + reach,
  }
}

export function place(model: model_id, index: number, value: number, snap = true) {
  const { target, min, max } = geometry(model, index)
  if (snap && Math.abs(value - target) < 1.3) return target
  return clamp(Math.round(value * 10) / 10, min, max)
}

export function tension_label(value: number) {
  return value < 42 ? 'Floja' : value > 58 ? 'Excesiva' : 'Correcta'
}

export function check_position(model: model_id, index: number, position: number, tension: number) {
  const { target } = geometry(model, index)
  if (position !== target) {
    const direction = position > target ? 'Baja' : 'Sube'
    if (index === 0) return 'Baja un poco más el tope hasta que toque la coronilla.'
    return direction + (index === 2 ? ' el marcador' : ' la cinta') + ' hasta la guía punteada.'
  }
  if (index >= 3 && tension < 42) return 'La cinta está floja. Aumenta un poco la tensión.'
  if (index >= 3 && tension > 58) return 'La cinta comprime la piel. Reduce la tensión.'
  return ''
}

// Inside this band the weight reads as evenly split between both feet.
export const balance_tolerance = 9

export function center_balance(value: number) {
  const next = clamp(Math.round(value), -45, 45)
  return Math.abs(next) < balance_tolerance ? 0 : next
}

export function balance_after_drag(start: number, dx: number) {
  return center_balance(start + dx / 0.54)
}

export function caliper_after_drag(
  start_x: number,
  start_y: number,
  dx: number,
  dy: number,
  radians: number,
) {
  // The jaws approach along the back of the arm, foreshortened in oblique views.
  const projection = Math.max(0.48, -Math.cos(radians) - 0.35 * Math.sin(radians))
  const offset = clamp(start_x + dx / projection, -7, 14)
  const drop = clamp(start_y + dy, -16, 16)
  return Math.hypot(offset, drop) < 2.5 ? { offset: 0, drop: 0 } : { offset, drop }
}

export type dock = { offset: number; drop: number }
export const caliper_start: dock = { offset: 10, drop: -8 }
export const caliper_aligned = ({ offset, drop }: dock) => offset === 0 && drop === 0

// Keyboard and button alternative to dragging: each press closes 4 cm of the gap.
export function caliper_approach({ offset, drop }: dock, step = 4): dock {
  const gap = Math.hypot(offset, drop)
  if (gap - step < 2.5) return { offset: 0, drop: 0 }
  const keep = (gap - step) / gap
  return { offset: Math.round(offset * keep * 10) / 10, drop: Math.round(drop * keep * 10) / 10 }
}

// Arrow keys nudge the caliper one centimetre along the view axes.
export function caliper_nudge(current: dock, dx: number, dy: number) {
  return caliper_after_drag(current.offset, current.drop, dx, dy, Math.PI)
}

// Skinfold grip: thumb and index finger take the fold about 2 cm above the mark (NHANES 2007).
export const grip_target = 2
export const grip_start = 6.5
export function place_grip(value: number) {
  const next = clamp(Math.round(value * 10) / 10, 0.5, 9)
  return Math.abs(next - grip_target) < 0.6 ? grip_target : next
}

// Needle of a spring caliper released at `open` millimetres: the jaws snap shut on the fold in a few
// tenths of a second, then the reading creeps down as the fat compresses, settling on `value` at 3 s.
export function caliper_needle(value: number, open: number, progress: number) {
  const p = clamp(progress, 0, 1)
  const creep = 0.5 + 0.04 * value
  const snap = Math.max(0, 1 - p / 0.09) ** 2
  return value + creep * (1 - p) ** 2 + (open - value - creep) * snap
}

// Holtain dial: 0 to 40 mm in one turn of the needle, a line every 0.2 mm (NHANES 2007, p. 3-19).
export const dial_range = 40

// Jaw opening, in millimetres, while the examiner squeezes the handles to place the caliper.
export const caliper_open = 34
