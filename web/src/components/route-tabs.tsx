import { Link } from "react-router-dom"

import { cn } from "@/lib/utils"

type RouteTab = {
  label: string
  href: string
}

export function RouteTabs({ tabs, active, label, className }: { tabs: readonly RouteTab[]; active: string; label: string; className?: string }) {
  return (
    <nav aria-label={label} className={cn("mb-5 flex overflow-x-auto border-b [scrollbar-width:none]", className)}>
      {tabs.map((tab) => (
        <Link
          key={tab.label}
          to={tab.href}
          aria-current={tab.label === active ? "page" : undefined}
          className="focus-ring flex min-h-11 shrink-0 items-center border-b-3 border-transparent px-3 text-body font-semibold text-muted-foreground -outline-offset-2! hover:text-foreground aria-[current=page]:border-accent-mark aria-[current=page]:text-foreground"
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
