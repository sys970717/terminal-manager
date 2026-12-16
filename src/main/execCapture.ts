// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
// 원격 명령 실행 결과 모으기 (electron 비의존)

export interface ExecResult {
  /** 종료 코드. 신호로 끝났거나 중간에 멈췄으면 null */
  exitCode: number | null
  signal?: string
  output: string
  /** 길어서 가운데를 뺀 글자 수 */
  omitted: number
  /** 스스로 끝나지 않고 멈춘 이유 */
  stopped?: 'timeout' | 'user' | 'cancelled'
}

const HEAD = 20_000
const TAIL = 40_000

/** 앞부분과 뒷부분만 남긴다 (큰 로그를 출력해도 메모리와 응답 크기가 늘지 않게) */
export function createCapture(
  head = HEAD,
  tail = TAIL
): { push(s: string): void; result(): { output: string; omitted: number } } {
  let first = ''
  let last = ''
  let omitted = 0
  return {
    push(s) {
      const room = head - first.length
      if (room > 0) {
        first += s.slice(0, room)
        s = s.slice(room)
      }
      if (!s) return
      last += s
      if (last.length > tail * 2) {
        omitted += last.length - tail
        last = last.slice(-tail)
      }
    },
    result() {
      const cut = Math.max(0, last.length - tail)
      const total = omitted + cut
      const rest = cut > 0 ? last.slice(cut) : last
      return {
        output:
          total > 0 ? `${first}\n... (${total} characters omitted) ...\n${rest}` : first + rest,
        omitted: total
      }
    }
  }
}

/** 터미널에 그릴 때 줄바꿈이 계단처럼 밀리지 않게 LF 를 CRLF 로 (이미 CRLF 면 그대로) */
export const toCrlf = (s: string): string => s.replace(/\r?\n/g, '\r\n')
