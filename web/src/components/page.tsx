import type { ComponentProps } from "react"

import { cn } from "@/lib/utils"

/** The body of a page: its width, its edges, and 16 px between trays. `narrow` is for a page that adds something: one column in the middle. */
export function Page({ narrow = false, className, ...props }: ComponentProps<"main"> & { narrow?: boolean }) {
  return <main className={cn("mx-auto flex w-full flex-col gap-4 px-4 py-6 sm:px-6 lg:px-8", narrow ? "max-w-[60rem]" : "max-w-[1600px]", className)} {...props} />
}

/** Stands in for a page while its code loads. */
export function PageLoading() {
  return (
    <Page aria-busy="true" aria-label="Loading page" className="animate-pulse motion-reduce:animate-none">
      <div className="h-9 w-52 rounded-control bg-muted" />
      <div className="h-72 rounded-tray border bg-tray" />
    </Page>
  )
}
