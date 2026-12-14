// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
// 운영체제별 단축키 기준 키 (macOS 는 Cmd, 그 외는 Ctrl)

export const IS_MAC = navigator.userAgent.includes('Mac')
export const MOD = IS_MAC ? 'Cmd' : 'Ctrl'
export const modKey = (e: KeyboardEvent): boolean => (IS_MAC ? e.metaKey : e.ctrlKey)

/**
 * 물리 키 위치(code)로 판정한다 (한글 입력 상태나 Option 조합에서도 같게).
 * 원격 데스크톱·매크로 도구처럼 code 가 비어 오는 입력은 글자(key)로 판정한다.
 */
export const keyIs = (e: KeyboardEvent, code: string, ...keys: string[]): boolean =>
  e.code ? e.code === code : keys.includes(e.key.toLowerCase())

/** 터미널 검색: Windows 는 Ctrl+Shift+F (Ctrl+F 는 vim/less 의 "다음 페이지"), macOS 는 Cmd+F */
export const isSearchKey = (e: KeyboardEvent): boolean =>
  keyIs(e, 'KeyF', 'f') &&
  !e.altKey &&
  (IS_MAC ? e.metaKey && !e.ctrlKey && !e.shiftKey : e.ctrlKey && e.shiftKey && !e.metaKey)
export const SEARCH_KEY_LABEL = IS_MAC ? 'Cmd+F' : 'Ctrl+Shift+F'

/** 끊긴 SSH 탭 다시 연결: Windows Ctrl+Alt+R, macOS Cmd+Option+R */
export const isReconnectKey = (e: KeyboardEvent): boolean =>
  keyIs(e, 'KeyR', 'r') &&
  e.altKey &&
  !e.shiftKey &&
  (IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)
export const RECONNECT_KEY_LABEL = IS_MAC ? 'Cmd+Option+R' : 'Ctrl+Alt+R'

/** 글꼴 크기 단축키 (Ctrl/Cmd 와 함께): 1 = 크게, -1 = 작게, 0 = 기본값, undefined = 해당 없음 */
export function fontKeyDelta(e: KeyboardEvent): 1 | -1 | 0 | undefined {
  if (!modKey(e) || e.altKey) return undefined
  if (keyIs(e, 'Equal', '=', '+') || e.code === 'NumpadAdd') return 1
  if (keyIs(e, 'Minus', '-', '_') || e.code === 'NumpadSubtract') return -1
  if (keyIs(e, 'Digit0', '0') || e.code === 'Numpad0') return 0
  return undefined
}
