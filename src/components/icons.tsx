import type { ReactNode } from 'react'

/**
 * The app's icons: one small set of line drawings, drawn here so nothing is downloaded.
 * They take the colour of the text around them and are hidden from screen readers (the
 * words beside them say what they mean).
 */
function Icon({ children, size = 24, className = '' }: { children: ReactNode; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}>
      {children}
    </svg>
  )
}

type Props = { size?: number; className?: string }

export const IconHome = (p: Props) => (
  <Icon {...p}>
    <path d="M4 11.5 12 4l8 7.5" />
    <path d="M6 10v9.5h4.5V14h3v5.5H18V10" />
  </Icon>
)
export const IconGrid = (p: Props) => (
  <Icon {...p}>
    <rect x="4" y="4" width="7" height="7" rx="1.5" />
    <rect x="13" y="4" width="7" height="7" rx="1.5" />
    <rect x="4" y="13" width="7" height="7" rx="1.5" />
    <rect x="13" y="13" width="7" height="7" rx="1.5" />
  </Icon>
)
export const IconList = (p: Props) => (
  <Icon {...p}>
    <path d="M9 6.5h11M9 12h11M9 17.5h11" />
    <path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />
  </Icon>
)
export const IconTag = (p: Props) => (
  <Icon {...p}>
    <path d="M20.5 13.3 13.3 20.5a1.9 1.9 0 0 1-2.7 0L3.5 13.4V4h9.4l7.6 7.6a1.2 1.2 0 0 1 0 1.7Z" />
    <path d="M8 8.5h.01" />
  </Icon>
)
export const IconPlus = (p: Props) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
)
export const IconPlusCircle = (p: Props) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 8.5v7M8.5 12h7" />
  </Icon>
)
export const IconMore = (p: Props) => (
  <Icon {...p}>
    <path d="M5 12h.01M12 12h.01M19 12h.01" />
  </Icon>
)
export const IconSearch = (p: Props) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4 4" />
  </Icon>
)
export const IconClose = (p: Props) => (
  <Icon {...p}>
    <path d="m6 6 12 12M18 6 6 18" />
  </Icon>
)
export const IconCheck = (p: Props) => (
  <Icon {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
)
export const IconChevronRight = (p: Props) => (
  <Icon {...p}>
    <path d="m9.5 6 6 6-6 6" />
  </Icon>
)
export const IconChevronLeft = (p: Props) => (
  <Icon {...p}>
    <path d="m14.5 6-6 6 6 6" />
  </Icon>
)
export const IconSold = (p: Props) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M14.5 9.2c-.5-.8-1.4-1.2-2.5-1.2-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1.1 0-2-.4-2.5-1.2M12 6.5V8m0 8v1.5" />
  </Icon>
)
export const IconBox = (p: Props) => (
  <Icon {...p}>
    <path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5v-7Z" />
    <path d="M4 8.5 12 13l8-4.5M12 13v7" />
  </Icon>
)
export const IconCamera = (p: Props) => (
  <Icon {...p}>
    <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-9Z" />
    <circle cx="12" cy="13" r="3.5" />
  </Icon>
)
export const IconImage = (p: Props) => (
  <Icon {...p}>
    <rect x="4" y="5" width="16" height="14" rx="2" />
    <path d="m4 16 4.5-4.5 4 4L15 13l5 5" />
    <path d="M9 9.5h.01" />
  </Icon>
)
export const IconClipboard = (p: Props) => (
  <Icon {...p}>
    <rect x="6" y="5" width="12" height="15" rx="2" />
    <path d="M9.5 5V4h5v1M9 11h6M9 15h4" />
  </Icon>
)
export const IconTruck = (p: Props) => (
  <Icon {...p}>
    <path d="M3.5 7h10v9h-10zM13.5 10h4l3 3v3h-7" />
    <circle cx="7.5" cy="17.5" r="1.7" />
    <circle cx="16.5" cy="17.5" r="1.7" />
  </Icon>
)
export const IconAlert = (p: Props) => (
  <Icon {...p}>
    <path d="M12 4.5 3.5 19h17L12 4.5Z" />
    <path d="M12 10v4M12 16.5h.01" />
  </Icon>
)
export const IconBell = (p: Props) => (
  <Icon {...p}>
    <path d="M6.5 16.5v-5a5.5 5.5 0 0 1 11 0v5l1.5 1.5h-14l1.5-1.5ZM10 20.5h4" />
  </Icon>
)
export const IconClock = (p: Props) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
)
export const IconHeart = (p: Props) => (
  <Icon {...p}>
    <path d="M12 19.5s-7-4.3-7-9.3A3.7 3.7 0 0 1 12 8a3.7 3.7 0 0 1 7 2.2c0 5-7 9.3-7 9.3Z" />
  </Icon>
)
export const IconGear = (p: Props) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M18 6l-1.6 1.6M7.6 16.4 6 18" />
  </Icon>
)
export const IconSync = (p: Props) => (
  <Icon {...p}>
    <path d="M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 12a7.5 7.5 0 0 1 13-5.1" />
    <path d="M17.5 3.5v3.4h-3.4M6.5 20.5v-3.4h3.4" />
  </Icon>
)
export const IconExternal = (p: Props) => (
  <Icon {...p}>
    <path d="M13 5h6v6M19 5l-8 8M10 6.5H6A1.5 1.5 0 0 0 4.5 8v10A1.5 1.5 0 0 0 6 19.5h10a1.5 1.5 0 0 0 1.5-1.5v-4" />
  </Icon>
)
export const IconTrash = (p: Props) => (
  <Icon {...p}>
    <path d="M5 7h14M9.5 7V5h5v2M7 7l.8 12h8.4L17 7M10.5 11v5M13.5 11v5" />
  </Icon>
)
export const IconStar = (p: Props) => (
  <Icon {...p}>
    <path d="m12 4.5 2.3 4.8 5.2.7-3.8 3.6.9 5.2L12 16.3l-4.6 2.5.9-5.2-3.8-3.6 5.2-.7L12 4.5Z" />
  </Icon>
)
export const IconFilter = (p: Props) => (
  <Icon {...p}>
    <path d="M4.5 6.5h15M7.5 12h9M10.5 17.5h3" />
  </Icon>
)
export const IconReceipt = (p: Props) => (
  <Icon {...p}>
    <path d="M6 3.5h12v17l-2.4-1.6-2.4 1.6-2.4-1.6-2.4 1.6-2.4-1.6Z" />
    <path d="M9 8.5h6M9 12h6M9 15.5h3.5" />
  </Icon>
)
export const IconSupplies = (p: Props) => (
  <Icon {...p}>
    <path d="M4 8.5 12 4.5l8 4v7.5l-8 4-8-4Z" />
    <path d="M4 8.5l8 4 8-4M12 12.5V20" />
  </Icon>
)
export const IconChart = (p: Props) => (
  <Icon {...p}>
    <path d="M4 20h16" />
    <path d="M7 20v-6M12 20V6M17 20v-9.5" />
  </Icon>
)
export const IconDownload = (p: Props) => (
  <Icon {...p}>
    <path d="M12 4v10.5M7.5 10.5 12 15l4.5-4.5" />
    <path d="M5 16.5v2A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-2" />
  </Icon>
)
