import { GridViewIcon, ListViewIcon } from "@/components/icons"

export type View = "grid" | "list"

const views = [{ view: "grid", label: "Grid", icon: GridViewIcon }, { view: "list", label: "List", icon: ListViewIcon }] as const

/** Looks like the environment switch, and is as high as one control. */
export function ViewSwitch({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  return (
    <div role="group" aria-label="View" className="flex h-(--control) shrink-0 gap-0.5 rounded-card border bg-tray p-0.5">
      {views.map(({ view: value, label, icon: Icon }) => (
        <button key={value} type="button" aria-label={label} title={label} aria-pressed={view === value} onClick={() => onChange(value)} className="focus-ring grid w-10 place-items-center rounded-control border border-transparent text-muted-foreground -outline-offset-2! hover:text-foreground aria-pressed:border-border aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-raised">
          <Icon size={18} />
        </button>
      ))}
    </div>
  )
}
