import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

/** The body of a page: its width, its edges, and 16 px between trays. */
export function Page({ className, children }: { className?: string; children: ReactNode }) {
  return <main className={cn("mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-4 py-6 sm:px-6 lg:px-8", className)}>{children}</main>
}
