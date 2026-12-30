import { type ReactElement, useState } from "react"
import { CheckIcon, CopyIcon } from "@/components/icons"

import { Button } from "@/components/ui/button"

/** Copies `text`. With `children` it shows words next to the icon. Browsers allow copying only over HTTPS or on localhost. */
export function CopyButton({ text, label, children }: { text: string; label: string; children?: string }): ReactElement | null {
  const [copied, setCopied] = useState(false)
  if (!window.isSecureContext) return null
  const copy = async () => {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }
  const icon = copied ? <CheckIcon /> : <CopyIcon />
  if (children) return <Button variant="ghost" onClick={copy} className="px-3">{icon}<span aria-live="polite">{copied ? "Copied" : children}</span></Button>
  return <Button variant="ghost" size="icon" title={label} aria-label={copied ? "Copied" : label} onClick={copy} className="-my-3">{icon}</Button>
}
