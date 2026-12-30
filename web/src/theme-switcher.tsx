import { PaletteIcon } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ThemeOptions } from "@/theme-options"

export function ThemeSwitcher() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon" aria-label="Choose theme and accent color" className="relative">
          <PaletteIcon />
          <span className="absolute right-1 bottom-1 size-2 rounded-full border border-card bg-accent" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[min(20rem,calc(100vw-2rem))] space-y-4 p-4">
        <ThemeOptions />
        <p className="text-small text-muted-foreground">Saved in this browser.</p>
      </PopoverContent>
    </Popover>
  )
}
