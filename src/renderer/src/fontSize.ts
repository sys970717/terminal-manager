// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
// 터미널 글꼴 크기. 모든 탭이 같은 값을 쓰고, 앱을 다시 켜도 유지한다 (localStorage)
import { useSyncExternalStore } from 'react'

export const FONT_DEFAULT = 14
export const FONT_MIN = 8
export const FONT_MAX = 32
const KEY = 'tm.fontSize'

export const clampFont = (n: number): number =>
  Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(n)))

function load(): number {
  try {
    const v = Number(localStorage.getItem(KEY))
    return v ? clampFont(v) : FONT_DEFAULT
  } catch {
    return FONT_DEFAULT
  }
}

let size = load()
const listeners = new Set<() => void>()

export const getFontSize = (): number => size

/** 바꾼 값을 돌려준다 (범위 밖이면 끝값에서 멈춘다) */
export function setFontSize(next: number): number {
  const v = clampFont(next)
  if (v === size) return v
  size = v
  try {
    localStorage.setItem(KEY, String(v))
  } catch {
    // 저장 못 해도 이번 실행에는 적용된다
  }
  for (const l of listeners) l()
  return v
}

export const changeFontSize = (delta: number): number => setFontSize(size + delta)

export function useFontSize(): number {
  return useSyncExternalStore((cb) => {
    listeners.add(cb)
    return () => listeners.delete(cb)
  }, getFontSize)
}
