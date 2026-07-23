import { useEffect, useState } from 'react'
import { extractVibrantColor } from '../utils/color'

// Artwork data URLs only change when the track changes, so cache by the
// full string to avoid re-sampling the same image on every re-render.
const cache = new Map<string, string>()

export function useDominantColor(imageUrl: string | null): string | null {
  const [color, setColor] = useState<string | null>(imageUrl ? (cache.get(imageUrl) ?? null) : null)

  useEffect(() => {
    if (!imageUrl) {
      setColor(null)
      return
    }
    const cached = cache.get(imageUrl)
    if (cached) {
      setColor(cached)
      return
    }
    let cancelled = false
    extractVibrantColor(imageUrl).then((result) => {
      if (cancelled || !result) return
      cache.set(imageUrl, result)
      setColor(result)
    })
    return () => {
      cancelled = true
    }
  }, [imageUrl])

  return color
}
