// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
// MCP 명령 실행의 승인과 순서 (electron 비의존)
// 요청 → 검사(허용된 세션, 보이지 않는 글자) → 사용자 승인 → 실행 → 기록
// - 승인 없이 실행되는 경로는 없다. 시간 초과·취소·끄기는 모두 거부로 본다.
// - 같은 세션의 명령은 한 번에 하나씩 실행한다 (탭에서 출력이 섞이지 않게).
import type { McpApproval } from '../shared/types'
import type { ExecResult } from './execCapture.ts'
import { t } from './i18n.ts'

export const APPROVAL_TIMEOUT_MS = 5 * 60_000
export const MAX_COMMAND = 8000
export const MAX_PENDING = 10

export interface BrokerSession {
  id: string
  name: string
  /** 승인 창에만 보여 준다 (user@host:port). 클라이언트에는 보내지 않는다 */
  target: string
}

export interface AuditEntry {
  session: string
  sessionId: string
  command: string
  decision: 'approved' | 'denied' | 'expired' | 'cancelled'
  exitCode?: number | null
  stopped?: ExecResult['stopped']
  error?: string
  ms?: number
}

export interface BrokerDeps {
  /** 지금 허용된 세션 (꺼져 있으면 빈 목록) */
  sessions(): BrokerSession[]
  exec(
    sessionId: string,
    command: string,
    opts: { timeoutMs: number; signal: AbortSignal }
  ): Promise<ExecResult>
  /** 승인 대기 목록이 바뀔 때마다 전체 목록 */
  onPending(list: McpApproval[]): void
  audit(e: AuditEntry): void
  newId(): string
  approvalTimeoutMs?: number
}

export interface McpBroker {
  run(
    args: { session: string; command: string; timeoutSec: number },
    signal: AbortSignal
  ): Promise<string>
  decide(id: string, ok: boolean): void
  pending(): McpApproval[]
  /** 대기 중인 승인과 실행 중인 명령을 모두 멈춘다. sessionId 를 주면 그 세션만 */
  cancelAll(sessionId?: string): void
}

// 줄바꿈과 탭을 뺀 제어 문자, 글자 방향을 바꾸거나 보이지 않는 글자. 승인 창에 보이는 것과 실행되는 것이 달라질 수 있다
const HIDDEN = /[^\P{C}\n\t]|[\p{Zl}\p{Zp}]/u

/** 실행할 명령을 정리한다. 받을 수 없으면 던진다 */
export function cleanCommand(raw: string): string {
  const command = raw.replace(/\r\n/g, '\n')
  if (!command.trim()) throw new Error(t('mcp.err.empty'))
  if (command.length > MAX_COMMAND) throw new Error(t('mcp.err.tooLong', { max: MAX_COMMAND }))
  if (HIDDEN.test(command)) throw new Error(t('mcp.err.hidden'))
  return command
}

/** 클라이언트에 돌려줄 글 */
export function formatResult(r: ExecResult, timeoutSec: number): string {
  const status =
    r.stopped === 'timeout'
      ? `stopped: timed out after ${timeoutSec}s`
      : r.stopped === 'user'
        ? 'stopped: the user stopped the command'
        : r.signal
          ? `killed by signal: ${r.signal}`
          : `exit code: ${r.exitCode ?? 'unknown'}`
  return `${status}\n--- output ---\n${r.output}`
}

export function createMcpBroker(deps: BrokerDeps): McpBroker {
  type Decision = AuditEntry['decision']
  interface Waiting {
    view: McpApproval
    settle: (d: Decision) => void
  }
  const waiting = new Map<string, Waiting>()
  const active = new Set<{ sessionId: string; ac: AbortController }>()
  const chains = new Map<string, Promise<unknown>>()

  const pending = (): McpApproval[] => [...waiting.values()].map((w) => w.view)

  const find = (key: string): BrokerSession => {
    const list = deps.sessions()
    const byId = list.find((s) => s.id === key)
    if (byId) return byId
    const byName = list.filter((s) => s.name === key)
    if (byName.length > 1) throw new Error(t('mcp.err.ambiguous', { name: key }))
    if (byName.length === 0) throw new Error(t('mcp.err.notAllowed', { name: key }))
    return byName[0]
  }

  const askUser = (s: BrokerSession, command: string, signal: AbortSignal): Promise<Decision> =>
    new Promise((resolve) => {
      const id = deps.newId()
      const settle = (d: Decision): void => {
        if (!waiting.delete(id)) return
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        deps.onPending(pending())
        resolve(d)
      }
      const onAbort = (): void => settle('cancelled')
      const timer = setTimeout(
        () => settle('expired'),
        deps.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS
      )
      waiting.set(id, {
        view: { id, sessionName: s.name, target: s.target, command },
        settle
      })
      signal.addEventListener('abort', onAbort, { once: true })
      deps.onPending(pending())
    })

  const runOne = async (
    s: BrokerSession,
    command: string,
    timeoutSec: number,
    signal: AbortSignal
  ): Promise<string> => {
    const log = (e: Omit<AuditEntry, 'session' | 'sessionId' | 'command'>): void =>
      deps.audit({ session: s.name, sessionId: s.id, command, ...e })
    if (signal.aborted) throw new Error(t('mcp.err.cancelled'))

    const decision = await askUser(s, command, signal)
    if (decision !== 'approved') {
      log({ decision })
      throw new Error(
        t(
          decision === 'denied'
            ? 'mcp.err.denied'
            : decision === 'expired'
              ? 'mcp.err.expired'
              : 'mcp.err.cancelled'
        )
      )
    }
    // 승인을 기다리는 사이 허용이 풀렸거나 접속 대상이 바뀌었으면 실행하지 않는다 (승인한 내용과 다르다)
    const now = deps.sessions().find((x) => x.id === s.id)
    if (!now || now.target !== s.target) {
      log({ decision: 'cancelled' })
      throw new Error(t('mcp.err.changed'))
    }

    const started = Date.now()
    try {
      const r = await deps.exec(s.id, command, { timeoutMs: timeoutSec * 1000, signal })
      log({
        decision,
        exitCode: r.exitCode,
        ...(r.stopped ? { stopped: r.stopped } : {}),
        ms: Date.now() - started
      })
      return formatResult(r, timeoutSec)
    } catch (e) {
      log({ decision, error: (e as Error).message, ms: Date.now() - started })
      throw e
    }
  }

  return {
    pending,
    decide: (id, ok) => waiting.get(id)?.settle(ok ? 'approved' : 'denied'),
    cancelAll(sessionId) {
      for (const a of [...active]) if (!sessionId || a.sessionId === sessionId) a.ac.abort()
    },
    async run({ session, command: raw, timeoutSec }, outer) {
      const s = find(session)
      const command = cleanCommand(raw)
      if (active.size >= MAX_PENDING) throw new Error(t('mcp.err.busy'))

      const entry = { sessionId: s.id, ac: new AbortController() }
      const abort = (): void => entry.ac.abort()
      if (outer.aborted) abort()
      outer.addEventListener('abort', abort, { once: true })
      active.add(entry)

      const prev = chains.get(s.id) ?? Promise.resolve()
      const job = prev.then(() => runOne(s, command, timeoutSec, entry.ac.signal))
      const tail = job.catch(() => undefined)
      chains.set(s.id, tail)
      try {
        return await job
      } finally {
        active.delete(entry)
        outer.removeEventListener('abort', abort)
        if (chains.get(s.id) === tail) chains.delete(s.id)
      }
    }
  }
}
