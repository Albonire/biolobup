import { useRef as use_ref } from 'react'

type cell = { char: string; id: number; way: string }

// A reading whose figures roll when they change, each on its own and in the direction of the change.
// While the value runs (a drag, the needle, a breath) the figures just switch, so they stay legible.
export function readout({ value }: { value: string }) {
  const memory = use_ref<{ value: string; time: number; next: number; cells: cell[] }>(undefined)
  const now = performance.now()
  const last = memory.current
  if (!last || last.value !== value) {
    const number = (text: string) => parseFloat(text.replace(',', '.'))
    const [from, to] = [last ? number(last.value) : NaN, number(value)]
    const rolling = last && now - last.time > 220
    const way = !rolling ? '' : to < from ? ' down' : ' up'
    let next = last?.next ?? 0
    // Figures are matched from the decimal end, so a tens digit stays a tens digit.
    const cells = [...value].map((char, i) => {
      const old = last?.cells[last.cells.length - value.length + i]
      return old?.char === char ? old : { char, id: next++, way }
    })
    memory.current = { value, time: now, next, cells }
  }
  return (
    <span className="readout">
      {memory.current!.cells.map((cell) => (
        <i key={cell.id} className={'figure_' + (cell.char >= '0' && cell.char <= '9' ? 'digit' : 'sign') + cell.way}>
          {cell.char}
        </i>
      ))}
    </span>
  )
}
