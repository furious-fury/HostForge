import type { ReactNode } from "react"

type Column<Row> = {
  label: string
  render: (row: Row) => ReactNode
  /** Use the code font: addresses, times, commits and numbers. */
  mono?: boolean
  /** For a fact that the page of the row shows too. */
  hideOnPhone?: boolean
}

type DataTableProps<Row> = {
  label: string
  /** The first column names the row and links to it. */
  columns: readonly Column<Row>[]
  rows: readonly Row[]
  rowKey: (row: Row) => string
}

/**
 * A table on desktop and a list on a phone, from the same elements. The roles
 * are written out because `display: block` removes them from a real table.
 */
export function DataTable<Row>({ label, columns, rows, rowKey }: DataTableProps<Row>) {
  return (
    <div className="overflow-x-auto">
      <table role="table" aria-label={label} className="w-full text-body max-md:block">
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row">
            {columns.map((column) => <th key={column.label} role="columnheader" scope="col" className="border-b px-3.5 py-2.5 text-left font-mono text-small font-normal whitespace-nowrap text-muted-foreground">{column.label}</th>)}
          </tr>
        </thead>
        <tbody role="rowgroup" className="divide-y max-md:block">
          {rows.map((row) => (
            <tr key={rowKey(row)} role="row" className="max-md:block max-md:py-2.5">
              {columns.map((column, index) => index === 0
                ? <th key={column.label} role="rowheader" scope="row" className="px-3.5 py-2.5 text-left font-semibold max-md:block max-md:py-0 max-md:[&_a]:flex max-md:[&_a]:min-h-11 max-md:[&_a]:items-center">{column.render(row)}</th>
                : (
                  <td key={column.label} role="cell" className={`px-3.5 py-2.5 text-muted-foreground max-md:flex max-md:items-center max-md:justify-between max-md:gap-4 max-md:py-1 max-md:has-[>span:last-child:empty]:hidden ${column.mono ? "font-mono text-small" : ""} ${column.hideOnPhone ? "max-md:hidden" : ""}`}>
                    <span aria-hidden="true" className="font-sans text-small md:hidden">{column.label}</span>
                    <span className="min-w-0 wrap-anywhere max-md:text-right">{column.render(row)}</span>
                  </td>
                ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
