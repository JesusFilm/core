'use client'

import { useEffect } from 'react'

declare const window: any
const globalScope = globalThis as any
if (
  typeof window !== 'undefined' &&
  (window.ResizeObserver == null || globalScope.ResizeObserver == null)
) {
  try {
    const Mod = require('resize-observer-polyfill')
    const Polyfill = Mod?.default ?? Mod
    if (typeof Polyfill === 'function') {
      window.ResizeObserver = Polyfill
      globalScope.ResizeObserver = Polyfill
    }
  } catch {}
}

export function useResizeObserverPolyfill(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (window.ResizeObserver != null) return

    void import(
      /* webpackChunkName: "resize-observer-polyfill" */ 'resize-observer-polyfill'
    ).then((mod) => {
      window.ResizeObserver = mod.default
    })
  }, [])
}

export function ResizeObserverPolyfill(): null {
  useResizeObserverPolyfill()
  return null
}

export default ResizeObserverPolyfill
