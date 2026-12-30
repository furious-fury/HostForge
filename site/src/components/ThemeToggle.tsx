import { Moon, Sun } from "lucide-react";

import { useSiteTheme } from "../hooks/useSiteTheme";

export function ThemeToggle() {
  const { cycleTheme } = useSiteTheme();
  return (
    <button
      type="button"
      onClick={cycleTheme}
      title="Light or dark"
      aria-label="Change between light and dark"
      className="grid size-11 shrink-0 place-items-center rounded-control text-muted transition-colors hover:text-text"
    >
      <Sun size={20} strokeWidth={1.5} aria-hidden className="hidden dark:block" />
      <Moon size={20} strokeWidth={1.5} aria-hidden className="dark:hidden" />
    </button>
  );
}
