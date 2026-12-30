import type { ReactNode } from "react"

import { BrandMark } from "@/components/brand-mark"
import { EmptyState } from "@/components/states"
import { Tray } from "@/components/tray"

/** A whole page with one message, for when the menu cannot be shown. */
export function MessagePage({ title, about, action, children }: { title: string; about: string; action: ReactNode; children: ReactNode }) {
  return (
    <main className="flex min-h-svh flex-col bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-8">
        <div className="flex items-center gap-2.5"><BrandMark /><span className="text-body font-semibold">HostForge</span></div>
        <h1 className="text-title font-semibold tracking-tight">{title}</h1>
        <Tray title={about}><EmptyState action={<div className="flex flex-wrap justify-center gap-2">{action}</div>}>{children}</EmptyState></Tray>
      </div>
    </main>
  )
}
