import { orbitRules, type Seat } from '@mini/contracts'
import { Problem } from '../publishing/problem'
const { width, height, connect } = orbitRules

// The client can choose a column only. Gravity, turn and winning cells are authoritative.
export function drop(cells: string, turn: Seat, column: number) {
  if (!Number.isInteger(column) || column < 0 || column >= width) throw new Problem('无效的列', 400)
  let row = height - 1
  while (row >= 0 && cells[row * width + column] !== '0') row--
  if (row < 0) throw new Problem('这一列已满', 409)
  const last = row * width + column
  cells = cells.slice(0, last) + turn + cells.slice(last + 1)
  const line: number[] = []
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ]) {
    const hits = [last]
    for (const side of [-1, 1]) {
      let x = column + side * dx,
        y = row + side * dy
      while (x >= 0 && x < width && y >= 0 && y < height && cells[y * width + x] === String(turn)) {
        hits.push(y * width + x)
        x += dx * side
        y += dy * side
      }
    }
    if (hits.length >= connect) {
      line.push(...hits)
      break
    }
  }
  return { cells, last, line }
}
