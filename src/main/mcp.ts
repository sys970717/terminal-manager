// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
// MCP 연결 (Electron 연결부). 로직은 mcpHttp / mcpProtocol / mcpBroker 에 있다.
// - 사용자가 켜기 전에는 포트를 열지 않는다.
// - 토큰과 비밀번호는 렌더러로 보내지 않는다. 접속 설정은 main 이 클립보드에 넣는다.
import { app, clipboard, ipcMain, safeStorage, shell, type BrowserWindow } from 'electron'
import { randomUUID } from 'crypto'
import * as fs from 'fs'
import { join } from 'path'
import type { McpStatus } from '../shared/types'
import type { ExecResult } from './execCapture.ts'
import { createMcpBroker, type AuditEntry, type BrokerSession } from './mcpBroker.ts'
import {
  clientConfigJson,
  isValidPort,
  mcpUrl,
  newMcpToken,
  parseMcpConfig,
  type McpConfig
} from './mcpConfig.ts'
import { createMcpHttpServer } from './mcpHttp.ts'
import { createMcpProtocol } from './mcpProtocol.ts'
import { getTree } from './sessionStore'
import { getMcpTerm, setMcpTermListener, type TermBackend } from './terms'
import { t } from './i18n.ts'

/** 화면이 전용 탭을 여는 데 기다리는 시간 (접속 시간이 아니라 탭이 생기는 시간) */
const OPEN_TAB_TIMEOUT_MS = 10_000
const LOG_MAX_BYTES = 1024 * 1024

const configPath = (): string => join(app.getPath('userData'), 'mcp.json')
const logPath = (): string => join(app.getPath('userData'), 'mcp-log.jsonl')

export function registerMcp(getWindow: () => BrowserWindow | null): { stop(): void } {
  let config: McpConfig = parseMcpConfig(
    fs.existsSync(configPath()) ? fs.readFileSync(configPath(), 'utf8') : undefined
  )
  let token = ''
  let error: string | undefined

  /** 파일에 쓴 뒤에만 메모리 설정을 바꾼다 */
  const save = (next: McpConfig): void => {
    const tmp = `${configPath()}.tmp`
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
    fs.renameSync(tmp, configPath())
    config = next
  }

  const encrypt = (plain: string): string => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error(t('mcp.err.noEncryption'))
    return safeStorage.encryptString(plain).toString('base64')
  }
  const loadToken = (): string => {
    if (token) return token
    if (!config.encToken) throw new Error(t('mcp.err.noToken'))
    try {
      token = safeStorage.decryptString(Buffer.from(config.encToken, 'base64'))
    } catch {
      throw new Error(t('mcp.err.tokenUnreadable'))
    }
    return token
  }

  // ───── 기록 (명령과 결과 상태만. 출력 내용은 남기지 않는다) ─────
  let logQueue: Promise<void> = Promise.resolve()
  const audit = (e: AuditEntry): void => {
    const line = JSON.stringify({ time: new Date().toISOString(), ...e }) + '\n'
    logQueue = logQueue
      .then(async () => {
        const size = await fs.promises.stat(logPath()).then(
          (s) => s.size,
          () => 0
        )
        if (size > LOG_MAX_BYTES) await fs.promises.rename(logPath(), `${logPath()}.old`)
        await fs.promises.appendFile(logPath(), line, 'utf8')
      })
      .catch((err) => console.error('mcp-log write failed', err))
  }

  // ───── 전용 탭에서 실행 ─────
  const allowedSessions = (): BrokerSession[] =>
    config.enabled && http.port !== undefined
      ? getTree()
          .sessions.filter((s) => config.allowed.includes(s.id))
          .map((s) => ({ id: s.id, name: s.name, target: `${s.username}@${s.host}:${s.port}` }))
      : []
  const targetOf = (id: string): string | undefined =>
    allowedSessions().find((s) => s.id === id)?.target

  /** 전용 탭이 실제로 접속한 대상. 세션을 고친 뒤 예전 서버에 붙어 있는 탭을 다시 쓰지 않게 한다 */
  const openedTarget = new Map<string, string | undefined>()
  const tabWaiters = new Set<(sessionId: string) => void>()
  setMcpTermListener((sessionId) => {
    openedTarget.set(sessionId, targetOf(sessionId))
    for (const w of [...tabWaiters]) w(sessionId)
  })

  const openTerm = (sessionId: string, signal: AbortSignal): Promise<TermBackend> => {
    const live = getMcpTerm(sessionId)
    if (live && openedTarget.get(sessionId) === targetOf(sessionId)) return Promise.resolve(live)
    live?.kill()
    const win = getWindow()
    if (!win || win.isDestroyed()) return Promise.reject(new Error(t('mcp.err.noWindow')))
    return new Promise((resolve, reject) => {
      const done = (fn: () => void): void => {
        clearTimeout(timer)
        tabWaiters.delete(onOpened)
        signal.removeEventListener('abort', onAbort)
        fn()
      }
      const onOpened = (id: string): void => {
        if (id !== sessionId) return
        const term = getMcpTerm(sessionId)
        done(() => (term ? resolve(term) : reject(new Error(t('ssh.ended')))))
      }
      const onAbort = (): void => done(() => reject(new Error(t('mcp.err.cancelled'))))
      const timer = setTimeout(
        () => done(() => reject(new Error(t('mcp.err.noWindow')))),
        OPEN_TAB_TIMEOUT_MS
      )
      tabWaiters.add(onOpened)
      signal.addEventListener('abort', onAbort, { once: true })
      win.webContents.send('mcp:openTab', sessionId)
    })
  }

  const exec = async (
    sessionId: string,
    command: string,
    opts: { timeoutMs: number; signal: AbortSignal }
  ): Promise<ExecResult> => {
    const term = await openTerm(sessionId, opts.signal)
    if (opts.signal.aborted) throw new Error(t('mcp.err.cancelled'))
    let onAbort = (): void => {}
    // 접속이 끝나기를 기다리는 중에도 취소되게 한다 (실행 중 취소는 exec 가 먼저 처리한다)
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => setImmediate(() => reject(new Error(t('mcp.err.cancelled'))))
      opts.signal.addEventListener('abort', onAbort, { once: true })
    })
    try {
      return await Promise.race([term.exec!(command, opts), cancelled])
    } finally {
      opts.signal.removeEventListener('abort', onAbort)
    }
  }

  const broker = createMcpBroker({
    sessions: allowedSessions,
    exec,
    newId: randomUUID,
    audit,
    onPending: (list) => {
      const win = getWindow()
      if (!win || win.isDestroyed()) return
      win.webContents.send('mcp:pendingChanged', list)
      // 다른 앱을 보고 있으면 작업 표시줄(Dock)로 알린다. 창을 앞으로 끌어오지는 않는다
      if (list.length > 0 && !win.isFocused()) {
        win.flashFrame(true)
        if (process.platform === 'darwin') app.dock?.bounce('informational')
      } else if (list.length === 0) win.flashFrame(false)
    }
  })

  const http = createMcpHttpServer({
    getToken: () => token,
    protocol: createMcpProtocol({
      version: app.getVersion(),
      listSessions: allowedSessions,
      runCommand: (args, signal) => {
        const win = getWindow()
        if (!win || win.isDestroyed()) return Promise.reject(new Error(t('mcp.err.noWindow')))
        return broker.run(args, signal)
      }
    })
  })

  // ───── 켜기 / 끄기 (겹쳐 불려도 순서대로) ─────
  let applying: Promise<void> = Promise.resolve()
  const apply = (): Promise<void> => {
    applying = applying.then(async () => {
      broker.cancelAll()
      await http.stop()
      error = undefined
      if (!config.enabled) return
      try {
        loadToken()
        await http.start(config.port)
      } catch (e) {
        error =
          (e as NodeJS.ErrnoException).code === 'EADDRINUSE'
            ? t('mcp.err.portInUse', { port: config.port })
            : (e as Error).message
      }
    })
    return applying
  }

  const status = (): McpStatus => ({
    enabled: config.enabled,
    running: http.port !== undefined,
    port: config.port,
    url: mcpUrl(config.port),
    allowed: config.allowed,
    ...(error ? { error } : {})
  })

  ipcMain.handle('mcp:status', status)
  ipcMain.handle('mcp:setEnabled', async (_e, on: unknown) => {
    if (on === true && !config.encToken) {
      const next = newMcpToken()
      save({ ...config, enabled: true, encToken: encrypt(next) })
      token = next
    } else save({ ...config, enabled: on === true })
    await apply()
    return status()
  })
  ipcMain.handle('mcp:setPort', async (_e, port: unknown) => {
    if (!isValidPort(port)) throw new Error(t('mcp.err.port'))
    if (port !== config.port) {
      save({ ...config, port })
      await apply()
    }
    return status()
  })
  ipcMain.handle('mcp:setAllowed', (_e, id: unknown, on: unknown) => {
    const known = new Set(getTree().sessions.map((s) => s.id))
    const allowed = new Set(config.allowed.filter((x) => known.has(x))) // 지운 세션은 정리한다
    if (typeof id === 'string' && known.has(id)) {
      if (on === true) allowed.add(id)
      else allowed.delete(id)
    }
    save({ ...config, allowed: [...allowed] })
    if (typeof id === 'string' && on !== true) broker.cancelAll(id)
    return status()
  })
  ipcMain.handle('mcp:copyConfig', () => {
    clipboard.writeText(clientConfigJson(config.port, loadToken()))
  })
  ipcMain.handle('mcp:resetToken', async () => {
    const next = newMcpToken()
    save({ ...config, encToken: encrypt(next) })
    token = next
    await apply() // 예전 토큰으로 열려 있던 연결도 끊는다
    return status()
  })
  ipcMain.handle('mcp:openLog', () => {
    if (!fs.existsSync(logPath())) throw new Error(t('mcp.err.noLog'))
    shell.showItemInFolder(logPath())
  })
  ipcMain.handle('mcp:pending', () => broker.pending())
  ipcMain.on('mcp:decide', (_e, id: unknown, ok: unknown) => {
    if (typeof id === 'string') broker.decide(id, ok === true)
  })

  void apply()
  return {
    stop: () => {
      broker.cancelAll()
      void http.stop()
    }
  }
}
