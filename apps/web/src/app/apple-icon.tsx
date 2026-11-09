import { appIcon } from '@/components/app-icon'

// iPhone / iPad Home Screen icon (iOS rounds the corners itself, so a full-bleed tile).
export const size = { width: 180, height: 180 }
export const contentType = 'image/png'

export default function AppleIcon() {
  return appIcon(180, { maskable: true })
}
