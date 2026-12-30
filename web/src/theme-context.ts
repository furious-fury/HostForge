import { createContext, useContext } from "react"

export type ThemeMode = "light" | "dark" | "system"

/** The colours of each accent are in index.css, under the same id. */
export const accents = [
  { id: "lime", label: "Lime" },
  { id: "sky", label: "Sky" },
  { id: "cobalt", label: "Cobalt" },
  { id: "violet", label: "Violet" },
  { id: "pink", label: "Pink" },
  { id: "graphite", label: "Graphite" },
] as const

export type Accent = (typeof accents)[number]["id"]

const defaultAccent: Accent = "lime"

// Accents from before the design system. "neutral" was saved on the first
// visit, so it does not show a choice.
const renamedAccents = new Map<string | null, Accent>([
  ["ocean", "cobalt"],
  ["indigo", "cobalt"],
  ["cyan", "sky"],
  ["rose", "pink"],
])

export function readMode(saved: string | null): ThemeMode {
  return saved === "light" || saved === "dark" ? saved : "system"
}

export function readAccent(saved: string | null): Accent {
  const known = accents.find((accent) => accent.id === saved)
  return known?.id ?? renamedAccents.get(saved) ?? defaultAccent
}

export type ThemeContextValue = {
  accent: Accent
  mode: ThemeMode
  setAccent: (accent: Accent) => void
  setMode: (mode: ThemeMode) => void
}

export const ThemeContext = createContext<ThemeContextValue | null>(null)

export function useTheme() {
  const context = useContext(ThemeContext)
  if (!context) throw new Error("useTheme must be used inside ThemeProvider")
  return context
}
