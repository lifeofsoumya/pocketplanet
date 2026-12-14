import { RefObject, useEffect, useRef, useState } from 'react'
import type { FileDropDetail } from '../api'

// Subscribes an element marked `data-drop-zone` to OS file drops (see
// installFileDrops in api.ts). Returns whether files are hovering over it.
export function useFileDrop(ref: RefObject<HTMLElement>, onDrop: (paths: string[]) => void): boolean {
  const [over, setOver] = useState(false)
  const onDropRef = useRef(onDrop)
  onDropRef.current = onDrop

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const enter = (): void => setOver(true)
    const leave = (): void => setOver(false)
    const drop = (e: Event): void => {
      setOver(false)
      onDropRef.current((e as CustomEvent<FileDropDetail>).detail.paths)
    }
    el.addEventListener('pp-dragover', enter)
    el.addEventListener('pp-dragleave', leave)
    el.addEventListener('pp-drop', drop)
    return () => {
      el.removeEventListener('pp-dragover', enter)
      el.removeEventListener('pp-dragleave', leave)
      el.removeEventListener('pp-drop', drop)
    }
  }, [ref])

  return over
}
