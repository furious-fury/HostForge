import { CheckIcon, DesktopIcon, MoonIcon, PaletteIcon, SunIcon } from "@phosphor-icons/react"

import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { accents, type ThemeMode, useTheme } from "@/theme-context"

const modes: Array<{ id: ThemeMode; label: string; icon: typeof SunIcon }> = [
  { id: "light", label: "Light", icon: SunIcon },
  { id: "dark", label: "Dark", icon: MoonIcon },
  { id: "system", label: "System", icon: DesktopIcon },
]

const option = "focus-ring flex min-h-11 items-center gap-2 rounded-control border px-3 text-body font-medium text-muted-foreground hover:text-foreground aria-pressed:border-foreground aria-pressed:bg-card aria-pressed:text-foreground"

export function ThemeSwitcher() {
  const { accent, mode, setAccent, setMode } = useTheme()

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon" aria-label="Choose theme and accent color" className="relative">
          <PaletteIcon />
          <span className="absolute right-1 bottom-1 size-2 rounded-full border border-card bg-accent" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[min(20rem,calc(100vw-2rem))] space-y-4 p-4">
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
        <div role="group" aria-label="Accent" className="space-y-2">
          <p className="text-small text-muted-foreground">Accent</p>
          <div className="grid grid-cols-2 gap-2">
            {accents.map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={accent === id} onClick={() => setAccent(id)} className={option}>
                <span data-accent={id} className="grid size-5 place-items-center rounded-md bg-accent text-accent-foreground">
                  {accent === id && <CheckIcon size={12} weight="bold" />}
                </span>
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="text-small text-muted-foreground">Saved in this browser.</p>
      </PopoverContent>
    </Popover>
  )
}
