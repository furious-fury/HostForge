import { CopyButton } from "@/components/copy-button"
import { ArrowSquareOutIcon } from "@/components/icons"
import { cn } from "@/lib/utils"

/** A public address on one line. `copy` adds a button that copies it. */
export function WebAddress({ url, copy = false, className }: { url: string; copy?: boolean; className?: string }) {
  const { host } = new URL(url)
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <a href={url} target="_blank" rel="noreferrer" className="focus-ring inline-flex min-w-0 items-center gap-1.5 rounded-control font-mono text-small text-foreground hover:underline max-md:min-h-11">
        <span title={host} className={cn("truncate", className)}>{host}</span>
        <ArrowSquareOutIcon size={14} aria-label="Opens in a new tab" className="shrink-0" />
      </a>
      {copy && <CopyButton text={url} label="Copy the address" />}
    </span>
  )
}
