import { Link } from "react-router-dom"

import { ListIcon } from "@/components/icons"
import type { MenuItem } from "@/components/side-menu"

const item = "focus-ring relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-small font-medium text-muted-foreground -outline-offset-4! hover:text-foreground aria-[current]:font-semibold aria-[current]:text-foreground"

/** The menu on a phone: three pages, and More for the rest. */
export function BottomBar({ items, active, onMore }: { items: readonly MenuItem[]; active: string; onMore: () => void }) {
  const inMore = !items.some(({ href }) => href === active)

  return (
    <nav aria-label="Quick menu" className="flex border-t bg-sidebar pb-[env(safe-area-inset-bottom)]">
      {items.map(({ label, href, icon: ItemIcon, count }) => (
        <Link key={href} to={href} aria-current={href === active ? "page" : undefined} className={item}>
          <ItemIcon size={20} menu={href === active ? "open" : "closed"} />
          <span className="max-w-full truncate px-1">{label}</span>
          {" "}
          {count ? <span className="absolute top-1 left-1/2 ml-2 min-w-5 rounded-full bg-accent px-1.5 text-center font-mono text-small leading-tight text-accent-foreground">{count}<span className="sr-only"> running</span></span> : null}
        </Link>
      ))}
      <button type="button" aria-haspopup="dialog" aria-current={inMore || undefined} onClick={onMore} className={item}>
        <ListIcon size={20} />
        More
      </button>
    </nav>
  )
}
