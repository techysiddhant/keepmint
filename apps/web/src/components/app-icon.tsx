import { ImageResponse } from 'next/og'

/**
 * The app icon (the yellow bookmark tile), drawn at build time as a PNG.
 * `maskable` keeps the mark inside the safe zone Android crops icons to.
 */
export function appIcon(size: number, { maskable = false } = {}) {
  const tile = maskable ? size : Math.round(size * 0.86)
  const mark = Math.round(size * (maskable ? 0.36 : 0.42))
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: maskable ? '#FFD43B' : 'transparent',
      }}
    >
      <div
        style={{
          width: tile,
          height: tile,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#FFD43B',
          borderRadius: maskable ? 0 : Math.round(tile * 0.24),
          border: maskable ? 'none' : `${Math.max(2, Math.round(size / 40))}px solid #111111`,
        }}
      >
        <svg width={mark * (12 / 14)} height={mark} viewBox="0 0 12 14" aria-hidden="true">
          <path d="M1 1h10v12L6 9.5 1 13z" fill="#111111" />
        </svg>
      </div>
    </div>,
    { width: size, height: size },
  )
}
