/** The seven blocks of the H: column and row. */
const blocks = [[0, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [2, 2]];

/** The H without its tile, in the color of the text. */
export function LogoBlocks({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
      {blocks.map(([column, row]) => (
        <rect key={`${column}${row}`} x={column * 5} y={row * 5} width="4" height="4" rx="0.8" />
      ))}
    </svg>
  );
}

/** The logo. Blocks of 4 px with a gap of 1 on a tile of 24 px, so the edges stay sharp. */
export function BrandMark() {
  return (
    <span className="grid size-6 shrink-0 place-items-center rounded-md bg-accent text-accent-ink">
      <LogoBlocks className="size-3.5" />
    </span>
  );
}
