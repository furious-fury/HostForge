/** The seven blocks of the H: column and row. Each is 4 px with a gap of 1, so the edges stay sharp. */
const blocks = [[0, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [2, 2]];

/** The logo. It is always lime, like the default accent of the app. */
export function BrandMark() {
  return (
    <svg className="shrink-0" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="6" fill="#cdf24a" />
      <g fill="#171c05">
        {blocks.map(([column, row]) => (
          <rect key={`${column}${row}`} x={5 + column * 5} y={5 + row * 5} width="4" height="4" rx="0.8" />
        ))}
      </g>
    </svg>
  );
}
