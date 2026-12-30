import type { ReactNode } from "react"
import { Link } from "react-router-dom"

import type { Icon } from "@/components/icons"
import { cn } from "@/lib/utils"

export type MenuItem = {
  label: string
  href: string
  icon: Icon
  /** Work that is running now. */
  count?: number
}

export type MenuGroup = { label: string; items: readonly MenuItem[] }

type SideMenuProps = {
  groups: readonly MenuGroup[]
  /** The href of the open page. */
  active: string
  collapsed?: boolean
  header?: ReactNode
  footer?: ReactNode
  className?: string
}

export function SideMenu({ groups, active, collapsed = false, header, footer, className }: SideMenuProps) {
  return (
    <div className={cn("flex h-full flex-col gap-3.5 overflow-y-auto border-r bg-sidebar px-3 py-3.5", collapsed ? "w-18" : "w-68", className)}>
      {header}
      <nav aria-label="Main" className="flex flex-col gap-3.5">
        {groups.map((group) => (
          <div key={group.label} role="group" aria-label={group.label}>
            {collapsed ? <span aria-hidden="true" className="mx-3 mb-2 block border-t" /> : <p aria-hidden="true" className="px-3 pb-1 text-small text-muted-foreground">{group.label}</p>}
            {group.items.map(({ label, href, icon: ItemIcon, count }) => (
              <Link
                key={href}
                to={href}
                title={collapsed ? label : undefined}
                aria-current={href === active ? "page" : undefined}
                className={cn("focus-ring relative flex min-h-11 items-center gap-2.5 rounded-control border border-transparent px-3 text-body font-medium text-muted-foreground hover:text-foreground aria-[current=page]:border-border aria-[current=page]:bg-card aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:shadow-raised", collapsed && "justify-center px-0")}
              >
                <ItemIcon size={18} menu={href === active ? "open" : "closed"} className="shrink-0" />
                <span className={collapsed ? "sr-only" : "min-w-0 flex-1 truncate"}>{label}</span>
                {" "}
                {count ? <span className={cn("min-w-5 rounded-full bg-accent px-1.5 text-center font-mono text-small text-accent-foreground", collapsed && "absolute top-0.5 right-0")}>{count}<span className="sr-only"> running</span></span> : null}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      {footer && <div className="mt-auto">{footer}</div>}
    </div>
  )
}
