import { useEffect, useLayoutEffect, useState } from "react"

import { type Accent, readAccent, readMode, ThemeContext, type ThemeMode } from "@/theme-context"

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(() => readMode(window.localStorage.getItem("hostforge-theme")))
  const [accent, setAccent] = useState<Accent>(() => readAccent(window.localStorage.getItem("hostforge-accent")))

  useLayoutEffect(() => {
    const root = document.documentElement
    const media = window.matchMedia("(prefers-color-scheme: dark)")
    const applyMode = () => root.classList.toggle("dark", mode === "dark" || (mode === "system" && media.matches))

    root.dataset.theme = mode
    root.dataset.accent = accent
    applyMode()
    media.addEventListener("change", applyMode)

    return () => media.removeEventListener("change", applyMode)
  }, [accent, mode])

  useEffect(() => {
    window.localStorage.setItem("hostforge-theme", mode)
    window.localStorage.setItem("hostforge-accent", accent)
  }, [accent, mode])

  return <ThemeContext value={{ accent, mode, setAccent, setMode }}>{children}</ThemeContext>
}
