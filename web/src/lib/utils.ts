import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// Without this, tailwind-merge reads "text-small" as a colour and drops it
// when a text colour follows.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["small", "body", "heading", "number", "title"],
      radius: ["block", "control", "card", "tray"],
      shadow: ["raised"],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
