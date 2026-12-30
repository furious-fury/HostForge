import { type ReactElement, useState } from "react"
import { CheckIcon, CopyIcon } from "@/components/icons"

import { Button } from "@/components/ui/button"

/** Copies `text`, or what it loads. With `children` it shows words next to the icon. Browsers allow copying only over HTTPS or on localhost. */
export function CopyButton({ text, label, children }: { text: string | (() => Promise<string>); label: string; children?: string }): ReactElement | null {
  const [state, setState] = useState<"copied" | "failed">()
  if (!window.isSecureContext) return null
  const show = (next: "copied" | "failed") => {
    setState(next)
    window.setTimeout(() => setState(undefined), 2000)
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(typeof text === "string" ? text : await text())
      show("copied")
    } catch {
      show("failed")
    }
  }
  const icon = state === "copied" ? <CheckIcon /> : <CopyIcon />
  const words = { copied: "Copied", failed: "Not copied" }
  if (children) return <Button variant="quiet" title={label} onClick={copy} className="px-3">{icon}<span aria-live="polite">{state ? words[state] : children}</span></Button>
  return <Button variant="ghost" size="icon" title={label} aria-label={state ? words[state] : label} onClick={copy} className="-my-3">{icon}</Button>
}
