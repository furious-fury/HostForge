import { useState } from "react"
import { ArrowSquareOutIcon, CheckIcon, CopyIcon } from "@/components/icons"

import { Button } from "@/components/ui/button"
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
      {/* Browsers allow copying only over HTTPS or on localhost. */}
      {copy && window.isSecureContext && <CopyButton text={url} label="Copy the address" />}
    </span>
  )
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }
  return (
    <Button variant="ghost" size="icon" title={label} aria-label={copied ? "Copied" : label} onClick={copy} className="-my-3">
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  )
}
