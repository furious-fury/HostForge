import type { ComponentType, ReactNode, SVGProps } from "react"
import {
  Activity, Add, ArrowDown, ArrowDown2, ArrowLeft, ArrowRight, ArrowRight2, ArrowUp2, Book1, Box, Box1,
  Calendar1, Chart2, ClipboardText, Clock, CloseCircle, Code, Code1, CodeCircle, Coin1, ColorSwatch, Copy, Cpu, Danger,
  Designtools, DocumentCode, DocumentDownload, DocumentUpload, Driver, Edit2, Element3, ExportSquare, Eye, Filter,
  Folder2, Global, Health, InfoCircle, Key, Layer, Lock1, Logout, MinusCirlce, Monitor, Moon, Pause, Play, Ram2,
  Refresh, SearchNormal1, Send2, Setting2, Setting4, ShieldTick, SidebarLeft, SidebarRight, Sun1, TextalignLeft, TickCircle, Trash, Wifi,
} from "iconsax-reactjs"
import type { Icon as IconsaxIcon } from "iconsax-reactjs"

import { cn } from "@/lib/utils"

// The only file that imports an icon library. docs/design-system.md, section 5:
// menu icons are duotone, and solid when their page is open. All others are outline.

type IconProps = Omit<SVGProps<SVGSVGElement>, "ref"> & {
  size?: number
  /** Only for items in the main menu. */
  menu?: "closed" | "open"
}

export type Icon = ComponentType<IconProps>

function iconsax(Source: IconsaxIcon): Icon {
  return function Icon({ size = "1em", menu, color = "currentColor", className, ...props }) {
    const variant = menu === "open" ? "Bold" : menu === "closed" ? "Bulk" : "Outline"
    return <Source aria-hidden={props["aria-label"] ? undefined : true} {...props} className={cn("shrink-0", className)} size={size} color={color} variant={variant} />
  }
}

/** Shapes Iconsax does not have, drawn with its 1.5 line. */
function drawn(shape: ReactNode): ComponentType<Omit<IconProps, "menu">> {
  return function Icon({ size = "1em", className, ...props }) {
    return <svg aria-hidden={props["aria-label"] ? undefined : true} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" {...props} className={cn("shrink-0", className)}>{shape}</svg>
  }
}

const DatabaseOutlineIcon = iconsax(Coin1)

export const ActivityIcon = iconsax(Activity)
export const ArchiveIcon = iconsax(Box)
export const ArrowClockwiseIcon = iconsax(Refresh)
export const ArrowDownIcon = iconsax(ArrowDown)
export const ArrowLeftIcon = iconsax(ArrowLeft)
export const ArrowRightIcon = iconsax(ArrowRight)
export const ArrowSquareOutIcon = iconsax(ExportSquare)
export const BookOpenIcon = iconsax(Book1)
export const BracketsCurlyIcon = iconsax(CodeCircle)
export const CalendarDotsIcon = iconsax(Calendar1)
export const CaretDownIcon = iconsax(ArrowDown2)
export const CaretRightIcon = iconsax(ArrowRight2)
export const CaretUpIcon = iconsax(ArrowUp2)
export const ChartBarIcon = iconsax(Chart2)
export const CheckCircleIcon = iconsax(TickCircle)
export const ClipboardIcon = iconsax(ClipboardText)
export const ClockIcon = iconsax(Clock)
export const CodeIcon = iconsax(Code1)
export const CopyIcon = iconsax(Copy)
export const CpuIcon = iconsax(Cpu)
export const CubeIcon = iconsax(Box1)
/** The menu versions of Iconsax's cylinder are coins with a money sign, so these two are drawn. */
export const DatabaseIcon: Icon = ({ menu, ...props }) => {
  if (!menu) return <DatabaseOutlineIcon {...props} />
  const { size = "1em", className, ...rest } = props
  return (
    <svg aria-hidden={rest["aria-label"] ? undefined : true} viewBox="0 0 24 24" width={size} height={size} fill="currentColor" {...rest} className={cn("shrink-0", className)}>
      <ellipse cx="12" cy="5.5" rx="8" ry="3.5" />
      <path opacity={menu === "open" ? 1 : 0.4} d="M4 8.4c1.7 1.4 4.7 2.1 8 2.1s6.3-.7 8-2.1V12c0 1.9-3.6 3.5-8 3.5S4 13.9 4 12zM4 15c1.7 1.4 4.7 2.1 8 2.1s6.3-.7 8-2.1v3.5c0 1.9-3.6 3.5-8 3.5s-8-1.6-8-3.5z" />
    </svg>
  )
}
/** A deploy, everywhere. */
export const DeployIcon = iconsax(Send2)
export const DesktopIcon = iconsax(Monitor)
export const DownloadSimpleIcon = iconsax(DocumentDownload)
export const EyeIcon = iconsax(Eye)
export const FileCodeIcon = iconsax(DocumentCode)
export const FolderIcon = iconsax(Folder2)
export const FunnelSimpleIcon = iconsax(Filter)
export const GearSixIcon = iconsax(Setting2)
export const GlobeIcon = iconsax(Global)
export const HardDrivesIcon = iconsax(Driver)
export const HeartbeatIcon = iconsax(Health)
export const KeyIcon = iconsax(Key)
export const LockKeyIcon = iconsax(Lock1)
export const MagnifyingGlassIcon = iconsax(SearchNormal1)
export const MemoryIcon = iconsax(Ram2)
export const MinusCircleIcon = iconsax(MinusCirlce)
export const MoonIcon = iconsax(Moon)
export const PaletteIcon = iconsax(ColorSwatch)
export const PauseIcon = iconsax(Pause)
export const PencilSimpleIcon = iconsax(Edit2)
export const PlayIcon = iconsax(Play)
export const PlusIcon = iconsax(Add)
export const ShieldCheckIcon = iconsax(ShieldTick)
export const SidebarFoldIcon = iconsax(SidebarLeft)
export const SidebarOpenIcon = iconsax(SidebarRight)
export const SignOutIcon = iconsax(Logout)
export const SlidersHorizontalIcon = iconsax(Setting4)
export const SquaresFourIcon = iconsax(Element3)
export const StackIcon = iconsax(Layer)
export const SunIcon = iconsax(Sun1)
export const TerminalWindowIcon = iconsax(Code)
export const TextAlignLeftIcon = iconsax(TextalignLeft)
export const TrashIcon = iconsax(Trash)
export const UploadSimpleIcon = iconsax(DocumentUpload)
export const WarningCircleIcon = iconsax(InfoCircle)
export const WarningIcon = iconsax(Danger)
export const WifiHighIcon = iconsax(Wifi)
export const WrenchIcon = iconsax(Designtools)
export const XCircleIcon = iconsax(CloseCircle)

export const CheckIcon = drawn(<path d="m5 12.5 4.5 4.5L19 7.5" />)
export const ListIcon = drawn(<path d="M3.5 7h17M3.5 12h17M3.5 17h17" />)
export const SpinnerIcon = drawn(<path d="M12 3a9 9 0 1 0 9 9" />)
export const XIcon = drawn(<path d="m6 6 12 12M18 6 6 18" />)
/** GitHub's own logo. */
export const GithubLogoIcon = drawn(<path fill="currentColor" stroke="none" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />)
