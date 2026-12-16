// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
// MCP HTTP 서버 (electron 비의존). 내 PC(127.0.0.1)에서만 열고, 요청마다 아래를 모두 확인한다.
// - Host 가 127.0.0.1 / localhost 인지: 다른 도메인을 내 PC 로 돌려 접속하는 공격(DNS rebinding) 차단
// - Origin 이 없는지: 웹페이지가 보낸 요청은 모두 거부
// - Authorization: Bearer <토큰>
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { createHash, randomUUID, timingSafeEqual } from 'crypto'
import { MCP_PATH } from './mcpConfig.ts'
import type { McpProtocol, RpcResponse } from './mcpProtocol.ts'

const MAX_BODY = 256 * 1024
/** 승인이나 긴 명령을 기다리는 동안 연결이 끊기지 않게 보내는 간격 */
const KEEPALIVE_MS = 15_000

export interface McpHttpDeps {
  protocol: McpProtocol
  getToken(): string
  keepAliveMs?: number
}

export interface McpHttpServer {
  /** 127.0.0.1 의 port 에서 연다 (0 이면 빈 포트). 실제 포트를 돌려준다 */
  start(port: number): Promise<number>
  /** 열린 연결까지 모두 끊는다 (진행 중인 요청은 취소된다) */
  stop(): Promise<void>
  readonly port: number | undefined
}

const sha = (s: string): Buffer => createHash('sha256').update(s).digest()
/** 길이와 내용이 시간 차이로 드러나지 않게 비교 */
export const tokenMatches = (got: string, want: string): boolean =>
  want.length > 0 && timingSafeEqual(sha(got), sha(want))

function readBody(req: IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (b: Buffer) => {
      size += b.length
      if (size > MAX_BODY) {
        req.pause()
        resolve(undefined)
      } else parts.push(b)
    })
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
    req.on('error', reject)
  })
}

export function createMcpHttpServer(deps: McpHttpDeps): McpHttpServer {
  let server: Server | null = null
  let port: number | undefined

  const json = (
    res: ServerResponse,
    status: number,
    body?: RpcResponse | { error: string },
    headers: Record<string, string> = {}
  ): void => {
    if (res.destroyed) return
    res.writeHead(status, {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'Cache-Control': 'no-store',
      ...headers
    })
    res.end(body ? JSON.stringify(body) : undefined)
  }

  const onRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`)
      return json(res, 403, { error: 'Forbidden host' })
    if (req.headers.origin !== undefined) return json(res, 403, { error: 'Forbidden origin' })
    if ((req.url ?? '').split('?')[0] !== MCP_PATH) return json(res, 404, { error: 'Not found' })
    const auth = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')
    if (!auth || !tokenMatches(auth[1], deps.getToken()))
      return json(res, 401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' })
    if (req.method !== 'POST')
      return json(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' })
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? ''))
      return json(res, 415, { error: 'Content-Type must be application/json' })

    const body = await readBody(req)
    if (body === undefined)
      return json(res, 413, { error: 'Request too large' }, { Connection: 'close' })
    let msg: unknown
    try {
      msg = JSON.parse(body)
    } catch {
      const error = { code: -32700, message: 'Parse error' }
      return json(res, 400, { jsonrpc: '2.0', id: null, error })
    }

    const ac = new AbortController()
    res.on('close', () => {
      if (!res.writableFinished) ac.abort() // 답을 다 보내기 전에 클라이언트가 끊었다
    })
    const sid = req.headers['mcp-session-id']
    const client = typeof sid === 'string' && sid.length <= 100 ? sid : undefined
    const m = msg as { method?: unknown; id?: unknown; params?: { _meta?: unknown } } | null
    const method = m?.method

    // 도구 호출은 승인을 기다리느라 오래 걸린다. 받을 수 있는 클라이언트에는 바로 응답을 열어 두고 주기적으로 신호를 보낸다
    const sse = method === 'tools/call' && /\btext\/event-stream\b/.test(req.headers.accept ?? '')
    let timer: ReturnType<typeof setInterval> | undefined
    if (sse) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
      res.flushHeaders()
      const progressToken = (m?.params?._meta as { progressToken?: unknown } | undefined)
        ?.progressToken
      let progress = 0
      timer = setInterval(() => {
        if (res.destroyed) return
        if (typeof progressToken === 'string' || typeof progressToken === 'number') {
          const note = {
            jsonrpc: '2.0',
            method: 'notifications/progress',
            params: { progressToken, progress: ++progress }
          }
          res.write(`event: message\ndata: ${JSON.stringify(note)}\n\n`)
        } else res.write(': waiting\n\n')
      }, deps.keepAliveMs ?? KEEPALIVE_MS)
    }

    let reply: RpcResponse | undefined
    try {
      reply = await deps.protocol.handle(msg, { client, signal: ac.signal })
    } finally {
      clearInterval(timer)
    }
    if (sse) {
      if (!res.destroyed)
        res.end(reply ? `event: message\ndata: ${JSON.stringify(reply)}\n\n` : undefined)
      return
    }
    if (!reply) return json(res, 202)
    const headers: Record<string, string> =
      method === 'initialize' && 'result' in reply ? { 'Mcp-Session-Id': randomUUID() } : {}
    json(res, 200, reply, headers)
  }

  return {
    start: (want) =>
      new Promise((resolve, reject) => {
        const s = createServer((req, res) => {
          onRequest(req, res).catch(() => {
            if (res.headersSent) res.destroy()
            else json(res, 500, { error: 'Internal error' })
          })
        })
        s.once('error', reject)
        s.listen(want, '127.0.0.1', () => {
          s.off('error', reject)
          s.on('error', () => {})
          server = s
          port = (s.address() as { port: number }).port
          resolve(port)
        })
      }),
    stop: () =>
      new Promise((resolve) => {
        const s = server
        server = null
        port = undefined
        if (!s) return resolve()
        s.close(() => resolve())
        s.closeAllConnections()
      }),
    get port() {
      return port
    }
  }
}
