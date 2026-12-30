import { NavLink } from "react-router-dom";

import { getDocsGrouped } from "../lib/docs";

function DocsMenu() {
  return (
    <nav aria-label="Documentation" className="space-y-6">
      {[...getDocsGrouped()].map(([group, docs]) => (
        <div key={group}>
          <p className="px-3 text-sm text-muted">{group}</p>
          <ul className="mt-1.5">
            {docs.map(({ meta }) => (
              <li key={meta.slug}>
                <NavLink
                  to={`/docs/${meta.slug}`}
                  className={({ isActive }) =>
                    `flex min-h-11 items-center rounded-control px-3 py-1.5 text-[15px] leading-snug transition-colors md:min-h-10 ${
                      isActive ? "bg-tray font-medium" : "text-muted hover:text-text"
                    }`
                  }
                >
                  {meta.title}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Beside the page on a wide screen. */
export function DocsSidebar() {
  return (
    <aside className="-ml-3 hidden w-56 shrink-0 md:block">
      <div className="sticky top-[72px] max-h-[calc(100dvh-72px)] overflow-y-auto pb-8 pt-10">
        <DocsMenu />
      </div>
    </aside>
  );
}

/** Above the page on a phone. Closed again on each new page, because the key changes. */
export function DocsPhoneMenu({ slug, title }: { slug: string; title: string }) {
  return (
    <details key={slug} className="group mb-8 rounded-[14px] border border-line bg-tray md:hidden">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-[14px] px-4 text-[15px] font-medium [&::-webkit-details-marker]:hidden">
        <span>
          <span className="sr-only">All pages. This page: </span>
          {title}
        </span>
        <span className="text-sm font-normal text-muted">
          <span className="group-open:hidden">All pages</span>
          <span className="hidden group-open:inline">Close</span>
        </span>
      </summary>
      <div className="border-t border-line px-1 py-4 [&_a.bg-tray]:bg-card">
        <DocsMenu />
      </div>
    </details>
  );
}
