import { useId, useState } from "react"
import { CaretDownIcon, CheckIcon, PlusIcon } from "@/components/icons"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

type SelectOption = string | {
  value: string
  label: string
  disabled?: boolean
  /** Makes something new instead of picking what exists. It has a plus, and a line above it. */
  creates?: boolean
}

const createsLine = "relative mt-2 before:absolute before:inset-x-0 before:-top-1 before:border-t before:border-border"

type AppSelectProps = {
  options: readonly SelectOption[]
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  placeholder?: string
  className?: string
  disabled?: boolean
  searchable?: boolean
  searchPlaceholder?: string
  emptyMessage?: string
  /** From a Field, so that its label and messages belong to the picker. */
  id?: string
  "aria-label"?: string
  "aria-describedby"?: string
  "aria-invalid"?: true
}

export function AppSelect({ options, value, defaultValue, onValueChange, placeholder, className, disabled, searchable = false, searchPlaceholder = "Search options...", emptyMessage = "No matching options.", id: givenID, "aria-label": ariaLabel, "aria-describedby": describedBy, "aria-invalid": invalid }: AppSelectProps) {
  const ownID = useId()
  const id = givenID ?? ownID
  const labels = { id, "aria-label": ariaLabel, "aria-describedby": describedBy, "aria-invalid": invalid }
  const [open, setOpen] = useState(false)
  const normalized = options.map((option) => typeof option === "string" ? { value: option, label: option, disabled: false, creates: false } : option)
  const initialValue = defaultValue ?? normalized[0]?.value
  const selectedValue = value ?? initialValue
  const selected = normalized.find((option) => option.value === selectedValue)

  if (searchable) {
    return <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button {...labels} type="button" variant="outline" role="combobox" aria-expanded={open} disabled={disabled} className={cn("min-w-0 justify-between border-border bg-card px-3 font-normal shadow-none", className)}>
          <span className={cn("flex min-w-0 items-center gap-2", !selected && "text-muted-foreground")}>{selected?.creates && <PlusIcon />}<span className="truncate">{selected?.label || placeholder || "Select an option"}</span></span>
          <CaretDownIcon className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0">
        <Command>
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList className="max-h-72">
            <CommandEmpty>{emptyMessage}</CommandEmpty>
            {normalized.map((option) => <CommandItem key={option.value} value={`${option.label} ${option.value}`} disabled={option.disabled} className={cn(option.creates && createsLine)} onSelect={() => { onValueChange?.(option.value); setOpen(false) }}>
              <CheckIcon className={cn("size-4", selectedValue === option.value ? "opacity-100" : "opacity-0")} />
              {option.creates && <PlusIcon />}
              <span className="truncate">{option.label}</span>
            </CommandItem>)}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  }

  return (
    <Select value={value} defaultValue={value === undefined ? initialValue : undefined} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger {...labels} className={cn("min-w-0", className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper">
        {normalized.map((option) => <SelectItem key={option.value} value={option.value} disabled={option.disabled} className={cn(option.creates && createsLine)}>{option.creates ? <span className="flex items-center gap-2"><PlusIcon />{option.label}</span> : option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}
