import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { CopyButton } from "@/components/copy-button"
import { Button } from "@/components/ui/button"

type SecretURLProps = {
  label: string
  /** What shows in place of the URL while it is hidden. */
  hidden: string
  /** Changes when the password changes. */
  id: string
  load: () => Promise<{ url: string }>
  /** Why the server did not give the URL. */
  explain: (error: Error) => string
  showAtOnce?: boolean
}

/** A URL with a password in it. The page asks for it on Show or Copy, and keeps it only while it shows. */
export function SecretURL({ label, hidden, id, load, explain, showAtOnce = false }: SecretURLProps) {
  const [shown, setShown] = useState(showAtOnce)
  const { data, error } = useQuery({ queryKey: ["secret-url", id], queryFn: load, enabled: shown, staleTime: Infinity, gcTime: 0, retry: false })
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3.5 pb-0">
      <div className="min-w-0 flex-1 basis-64">
        <p className="mb-0.5 text-small text-muted-foreground">{label}</p>
        <p className="font-mono text-small wrap-anywhere">{shown && data ? data.url : hidden}</p>
        {shown && error && <p role="alert" className="text-body text-bad">{explain(error)}</p>}
      </div>
      <div className="flex gap-2">
        <Button variant="quiet" aria-label={`${shown ? "Hide" : "Show"}: ${label}`} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</Button>
        <CopyButton text={async () => (shown && data ? data : await load()).url} label={`Copy: ${label}`}>Copy</CopyButton>
      </div>
    </div>
  )
}
