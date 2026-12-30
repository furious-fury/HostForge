import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

/** The body of a page: its width, its edges, and 16 px between trays. `narrow` is for a page that adds something: one column in the middle. */
export function Page({ narrow = false, className, children }: { narrow?: boolean; className?: string; children: ReactNode }) {
  return <main className={cn("mx-auto flex w-full flex-col gap-4 px-4 py-6 sm:px-6 lg:px-8", narrow ? "max-w-[60rem]" : "max-w-[1600px]", className)}>{children}</main>
}
