import { CheckIcon, DesktopIcon, MoonIcon, SunIcon } from "@/components/icons"
import { cn } from "@/lib/utils"
import { accents, type ThemeMode, useTheme } from "@/theme-context"

const modes: Array<{ id: ThemeMode; label: string; icon: typeof SunIcon }> = [
  { id: "light", label: "Light", icon: SunIcon },
  { id: "dark", label: "Dark", icon: MoonIcon },
  { id: "system", label: "System", icon: DesktopIcon },
]

const option = "focus-ring flex min-h-11 items-center gap-2 rounded-control border px-3 text-body font-medium text-muted-foreground hover:text-foreground aria-pressed:border-foreground aria-pressed:bg-card aria-pressed:text-foreground"

/** Light or dark, and the accent. Saved in the browser at once. */
export function ThemeOptions() {
  const { accent, mode, setAccent, setMode } = useTheme()

  return (
    <>
      <div role="group" aria-label="Theme" className="space-y-2">
        <p className="text-small text-muted-foreground">Theme</p>
        <div className="grid grid-cols-3 gap-2">
          {modes.map(({ id, label, icon: ModeIcon }) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)} className={cn(option, "justify-center gap-1.5 px-1")}>
              <ModeIcon size={16} />
              {label}
            </button>
          ))}
        </div>
      </div>
      <div role="group" aria-label="Accent" className="@container space-y-2">
        <p className="text-small text-muted-foreground">Accent</p>
        <div className="grid grid-cols-2 gap-2 @md:grid-cols-3">
          {accents.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={accent === id} onClick={() => setAccent(id)} className={option}>
              <span data-accent={id} className="grid size-5 place-items-center rounded-md bg-accent text-accent-foreground">
                {accent === id && <CheckIcon size={12} />}
              </span>
              {label}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
