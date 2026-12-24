'use client'

/**
 * Renders a crisp, deterministic 21x21 QR-style SVG matrix seeded from `value`.
 * Used for Digital Check-In Vouchers and Dynamic Bakong KHQR previews.
 */
export function QrPass({
  value,
  size = 148,
  accent = '#0f172a',
}: {
  value: string
  size?: number
  accent?: string
}) {
  const grid = 21
  const cells: boolean[][] = Array.from({ length: grid }, () => Array(grid).fill(false))

  const drawFinder = (r0: number, c0: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6
        const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4
        cells[r0 + r][c0 + c] = isBorder || isCenter
      }
    }
  }

  drawFinder(0, 0)
  drawFinder(0, grid - 7)
  drawFinder(grid - 7, 0)

  // Deterministic hash stream from `value`
  let seed = 2166136261
  for (let i = 0; i < value.length; i++) {
    seed ^= value.charCodeAt(i)
    seed = Math.imul(seed, 16777619)
  }

  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const inTopLeft = r < 8 && c < 8
      const inTopRight = r < 8 && c >= grid - 8
      const inBottomLeft = r >= grid - 8 && c < 8
      if (inTopLeft || inTopRight || inBottomLeft) continue

      if (r === 6 || c === 6) {
        cells[r][c] = (r + c) % 2 === 0
        continue
      }

      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      cells[r][c] = (seed & 1) === 1
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${grid} ${grid}`}
      role="img"
      aria-label={`QR code for ${value}`}
      style={{ display: 'block', margin: '0 auto', background: '#fff', padding: 8, borderRadius: 12, border: '1px solid #e2e8f0' }}
    >
      {cells.map((row, r) =>
        row.map((on, c) =>
          on ? <rect key={`${r}-${c}`} x={c} y={r} width={0.92} height={0.92} rx={0.15} fill={accent} /> : null
        )
      )}
    </svg>
  )
}
