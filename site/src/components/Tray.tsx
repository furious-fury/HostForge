import type { ReactNode } from "react";

/** A tinted tray with a title row, and a raised card in it. The same shape as in the app. */
export function Tray({ title, aside, children }: { title: string; aside: string; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col rounded-[18px] border border-line bg-tray p-[5px]">
      <p className="flex justify-between gap-3 px-3 py-2.5 font-mono text-sm">
        <span>{title}</span>
        <span className="text-muted">{aside}</span>
      </p>
      <div className="flex-1 overflow-hidden rounded-[13px] border border-line bg-card">{children}</div>
    </div>
  );
}
