import { type ReactNode, useLayoutEffect, useRef, useState } from "react"
import { ArrowDownIcon, CopyIcon, DownloadSimpleIcon, TextAlignLeftIcon } from "@/components/icons"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

export type LogLine = { id: string | number; text: string; error?: boolean }

type LogViewProps = {
  label: string
  lines: readonly LogLine[]
  /** The name of the downloaded file. */
  fileName: string
  /** Shown when there are no lines at all. */
  empty: string
  /** More buttons, before the others. */
  actions?: ReactNode
}

export function LogView({ label, lines, fileName, empty, actions }: LogViewProps) {
  const [search, setSearch] = useState("")
  const [wrap, setWrap] = useState(false)
  const [following, setFollowing] = useState(true)
  const [copied, setCopied] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)

  const needle = search.trim().toLowerCase()
  const visible = needle ? lines.filter((line) => line.text.toLowerCase().includes(needle)) : lines
  const allText = () => lines.map((line) => line.text).join("\n")

  useLayoutEffect(() => {
    const element = scroller.current
    if (element && following) element.scrollTop = element.scrollHeight
  }, [visible, following, wrap])

  const followIfAtEnd = () => {
    const element = scroller.current
    if (element) setFollowing(element.scrollHeight - element.scrollTop - element.clientHeight < 24)
  }

  const copy = async () => {
    await navigator.clipboard.writeText(allText())
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([allText()], { type: "text/plain" }))
    const link = document.createElement("a")
    link.href = url
    link.download = fileName
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b p-2">
        <Input type="search" aria-label={`Search ${label}`} placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} className="min-w-0 flex-1 basis-40" />
        {actions}
        <Button variant="quiet" aria-pressed={wrap} onClick={() => setWrap(!wrap)} className="px-3 aria-pressed:border-foreground"><TextAlignLeftIcon />Wrap</Button>
        {/* Browsers allow copying only over HTTPS or on localhost. */}
        {window.isSecureContext && <Button variant="quiet" onClick={copy} className="px-3"><CopyIcon /><span aria-live="polite">{copied ? "Copied" : "Copy"}</span></Button>}
        <Button variant="quiet" onClick={download} className="px-3"><DownloadSimpleIcon />Download</Button>
      </div>
      <div className="relative">
        <div ref={scroller} role="log" aria-label={label} tabIndex={0} onScroll={followIfAtEnd} className="focus-ring max-h-[min(36rem,70svh)] min-h-28 overflow-auto p-3.5 font-mono text-small text-muted-foreground -outline-offset-2!">
          {visible.length === 0
            ? <p className="font-sans">{lines.length === 0 ? empty : `No line contains "${search.trim()}".`}</p>
            : visible.map((line) => <div key={line.id} className={cn(wrap ? "whitespace-pre-wrap wrap-anywhere" : "whitespace-pre", line.error && "text-bad")}>{line.text || " "}</div>)}
        </div>
        {!following && <Button variant="outline" onClick={() => setFollowing(true)} className="absolute right-3 bottom-3"><ArrowDownIcon />Newest</Button>}
      </div>
    </div>
  )
}
