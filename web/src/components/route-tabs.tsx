import { useEffect, useRef } from "react"
import { Link } from "react-router-dom"

import { cn } from "@/lib/utils"

type RouteTab = {
  label: string
  href: string
}

export function RouteTabs({ tabs, active, label, className }: { tabs: readonly RouteTab[]; active: string; label: string; className?: string }) {
  const row = useRef<HTMLElement>(null)
  // On a phone the row is wider than the screen, so show the open tab.
  useEffect(() => {
    const open = row.current?.querySelector<HTMLElement>("[aria-current=page]")
    if (row.current && open) row.current.scrollLeft = open.offsetLeft - row.current.offsetLeft - (row.current.clientWidth - open.offsetWidth) / 2
  }, [active])

  return (
    <nav ref={row} aria-label={label} className={cn("mb-5 flex overflow-x-auto border-b [scrollbar-width:none]", className)}>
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
