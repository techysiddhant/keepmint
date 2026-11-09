import { appIcon } from '@/components/app-icon'

// Browser tab icon (favicon): the same yellow bookmark tile as the app icon.
export const size = { width: 32, height: 32 }
export const contentType = 'image/png'

export default function Icon() {
  return appIcon(32)
}
