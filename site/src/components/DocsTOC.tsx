import type { TocItem } from "../lib/mdRender";

export function DocsTOC({ items }: { items: TocItem[] }) {
  if (items.length === 0) return null;
  return (
    <aside className="hidden w-48 shrink-0 xl:block">
      <nav aria-label="On this page" className="sticky top-[72px] max-h-[calc(100dvh-72px)] overflow-y-auto pb-8 pt-10 text-sm">
        <p className="text-muted">On this page</p>
        <ul className="mt-3 border-l border-line">
          {items.map((item) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                className={`block py-1.5 leading-snug text-muted transition-colors hover:text-text ${item.depth === 3 ? "pl-7" : "pl-4"}`}
              >
                {item.text}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}
