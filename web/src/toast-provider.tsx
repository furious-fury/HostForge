import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react"

type ToastTone = "default" | "warning" | "error"
type ToastOptions = { tone?: ToastTone; duration?: number }
type Toast = { id: number; message: string; tone: ToastTone }
type ToastContextValue = { toast: (message: string, options?: ToastOptions) => void }

const ToastContext = createContext<ToastContextValue | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const lastID = useRef(0)
  const dismiss = useCallback((id: number) => setItems((current) => current.filter((item) => item.id !== id)), [])
  const toast = useCallback((message: string, options: ToastOptions = {}) => {
    const id = ++lastID.current
    setItems((current) => [...current, { id, message, tone: options.tone || "default" }])
    const duration = options.duration ?? 4000
    if (duration > 0) window.setTimeout(() => dismiss(id), duration)
  }, [dismiss])

  return <ToastContext.Provider value={{ toast }}>{children}<div className="pointer-events-none fixed right-5 bottom-20 lg:bottom-5 z-[100] flex w-[min(28rem,calc(100vw-2.5rem))] flex-col gap-2" role="status" aria-live="polite">{items.map((item) => <div key={item.id} className={`pointer-events-auto flex items-center gap-3 rounded-card border bg-card py-1.5 pr-1.5 pl-4 text-body font-medium shadow-raised ${item.tone === "warning" ? "border-warning text-warning" : item.tone === "error" ? "border-bad text-bad" : "text-foreground"}`}><span className="min-w-0 flex-1 wrap-anywhere">{item.message}</span><button type="button" className="focus-ring min-h-11 shrink-0 rounded-control px-3 text-small text-muted-foreground hover:text-foreground" onClick={() => dismiss(item.id)} aria-label="Dismiss notification">Dismiss</button></div>)}</div></ToastContext.Provider>
}

// The hook intentionally shares this module with its provider so they cannot
// drift onto different context instances.
// eslint-disable-next-line react-refresh/only-export-components
export function useToast() {
  const value = useContext(ToastContext)
  if (!value) throw new Error("useToast must be used within ToastProvider")
  return value.toast
}
