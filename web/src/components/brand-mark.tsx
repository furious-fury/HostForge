/** The seven blocks of the H: column and row. Each is 6 px with a gap of 1, so the edges stay sharp. */
const blocks = [[0, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [2, 2]]

/** The logo. The name stands next to it, so a screen reader skips it. */
export function BrandMark() {
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-control bg-accent text-accent-foreground">
      <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        {blocks.map(([column, row]) => <rect key={`${column}${row}`} x={column * 7} y={row * 7} width="6" height="6" rx="1.2" />)}
      </svg>
    </span>
  )
}
