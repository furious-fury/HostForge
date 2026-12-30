import { Link } from "react-router-dom"

type Environment = { label: string; href: string }

/** Links, not buttons: the environment is part of the page address. */
export function EnvironmentSwitch({ environments, active }: { environments: readonly Environment[]; active: string }) {
  return (
    <nav aria-label="Environment" className="flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-card border bg-tray p-0.5">
      {environments.map(({ label, href }) => (
        <Link
          key={href}
          to={href}
          aria-current={label === active ? "page" : undefined}
          className="focus-ring flex min-h-11 shrink-0 items-center rounded-control border border-transparent px-3.5 text-body font-semibold text-muted-foreground -outline-offset-2! hover:text-foreground aria-[current=page]:border-border aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:shadow-raised"
        >
          {label}
        </Link>
      ))}
    </nav>
  )
}
