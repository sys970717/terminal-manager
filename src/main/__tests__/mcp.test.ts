// MCP 연결: 설정, HTTP 인증, 프로토콜, 승인과 실행 순서
import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as path from 'node:path'
import { createCapture, toCrlf, type ExecResult } from '../execCapture.ts'
import { clientConfigJson, newMcpToken, parseMcpConfig } from '../mcpConfig.ts'
import { createMcpHttpServer, tokenMatches } from '../mcpHttp.ts'
import { createMcpProtocol, MCP_PROTOCOL_VERSIONS, type McpDeps } from '../mcpProtocol.ts'
import {
  cleanCommand,
  createMcpBroker,
  type AuditEntry,
  type BrokerDeps,
  type BrokerSession
} from '../mcpBroker.ts'
import type { McpApproval } from '../../shared/types'

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5))
const never = new AbortController().signal

// ───── 설정 ─────
test('설정: 파일이 없거나 깨졌거나 값이 이상하면 꺼진 상태', () => {
  for (const s of [undefined, '', '{', '[]', 'null', '{"enabled":"true"}', '{"enabled":1}'])
    assert.equal(parseMcpConfig(s).enabled, false, String(s))
  const c = parseMcpConfig('{"enabled":true,"port":80,"allowed":["a","a",1,null]}')
  assert.equal(c.enabled, true)
  assert.equal(c.port, 47821)
  assert.deepEqual(c.allowed, ['a'])
})

test('토큰은 매번 다르고, 접속 설정에는 주소와 토큰만 들어간다', () => {
  const a = newMcpToken()
  assert.notEqual(a, newMcpToken())
  assert.match(a, /^tm_[\w-]{43}$/)
  assert.deepEqual(JSON.parse(clientConfigJson(5000, a)), {
    mcpServers: {
      'terminal-manager': {
        type: 'http',
        url: 'http://127.0.0.1:5000/mcp',
        headers: { Authorization: `Bearer ${a}` }
      }
    }
  })
})

test('빈 토큰은 무엇과도 맞지 않는다', () => {
  assert.equal(tokenMatches('', ''), false)
  assert.equal(tokenMatches('a', 'a'), true)
  assert.equal(tokenMatches('a', 'b'), false)
})

// ───── 출력 모으기 ─────
test('출력: 짧으면 그대로, 길면 앞뒤만 남기고 뺀 글자 수를 알린다', () => {
  const s = createCapture(5, 5)
  s.push('abc')
  s.push('defgh')
  assert.deepEqual(s.result(), { output: 'abcdefgh', omitted: 0 })
  const c = createCapture(5, 5)
  for (let i = 0; i < 1000; i++) c.push('0123456789')
  const r = c.result()
  assert.equal(r.omitted, 10_000 - 10)
  assert.ok(r.output.startsWith('01234\n') && r.output.endsWith('\n56789'))
  assert.equal(toCrlf('a\nb\r\nc'), 'a\r\nb\r\nc')
})

// ───── 승인과 실행 ─────
const S: BrokerSession[] = [
  { id: 'id-1', name: 'web-1', target: 'deploy@web-1:22' },
  { id: 'id-2', name: 'dup', target: 'a@b:22' },
  { id: 'id-3', name: 'dup', target: 'a@c:22' }
]
const OK: ExecResult = { exitCode: 0, output: 'hello\n', omitted: 0 }

interface Rig {
  broker: ReturnType<typeof createMcpBroker>
  execs: string[]
  audits: AuditEntry[]
  list: () => McpApproval[]
  state: { sessions: BrokerSession[] }
}
function rig(over: Partial<BrokerDeps> = {}): Rig {
  const execs: string[] = []
  const audits: AuditEntry[] = []
  const state = { sessions: S }
  let list: McpApproval[] = []
  let n = 0
  const broker = createMcpBroker({
    sessions: () => state.sessions,
    exec: async (id, command) => {
      execs.push(`${id}:${command}`)
      return OK
    },
    onPending: (l) => void (list = l),
    audit: (e) => void audits.push(e),
    newId: () => `r${++n}`,
    ...over
  })
  return { broker, execs, audits, list: () => list, state }
}
const req = (
  command = 'ls',
  session = 'web-1'
): { session: string; command: string; timeoutSec: number } => ({
  session,
  command,
  timeoutSec: 60
})

test('승인하기 전에는 실행되지 않고, 승인하면 한 번 실행된다', async () => {
  const r = rig()
  const p = r.broker.run(req('df -h'), never)
  await tick()
  assert.deepEqual(r.execs, [])
  assert.deepEqual(r.list(), [
    { id: 'r1', sessionName: 'web-1', target: 'deploy@web-1:22', command: 'df -h' }
  ])
  r.broker.decide('r1', true)
  r.broker.decide('r1', true)
  assert.equal(await p, 'exit code: 0\n--- output ---\nhello\n')
  assert.deepEqual(r.execs, ['id-1:df -h'])
  assert.deepEqual(r.list(), [])
  assert.equal(r.audits[0].decision, 'approved')
  assert.ok(!JSON.stringify(r.audits).includes('hello'), '기록에 출력 내용이 없어야 한다')
})

test('거부·시간 초과·취소는 모두 실행하지 않고 기록에 남는다', async () => {
  const r = rig()
  const denied = r.broker.run(req(), never)
  await tick()
  r.broker.decide('r1', false)
  await assert.rejects(denied, /거부/)

  const ac = new AbortController()
  const cancelled = r.broker.run(req(), ac.signal)
  await tick()
  ac.abort()
  await assert.rejects(cancelled, /취소/)
  r.broker.decide('r2', true) // 늦은 승인은 아무 일도 하지 않는다

  const q = rig({ approvalTimeoutMs: 10 })
  await assert.rejects(q.broker.run(req(), never), /시간이 지나/)
  await tick()
  assert.deepEqual([...r.execs, ...q.execs], [])
  assert.deepEqual(
    [...r.audits, ...q.audits].map((a) => a.decision),
    ['denied', 'cancelled', 'expired']
  )
})

test('허용되지 않은 세션, 이름이 겹치는 세션은 승인 창도 띄우지 않는다', async () => {
  const r = rig()
  await assert.rejects(r.broker.run(req('ls', 'prod'), never), /허용되지 않았습니다/)
  await assert.rejects(r.broker.run(req('ls', 'dup'), never), /여러 개/)
  assert.deepEqual(r.list(), [])
  const p = r.broker.run(req('ls', 'id-3'), never)
  await tick()
  r.broker.decide('r1', true)
  await p
  assert.deepEqual(r.execs, ['id-3:ls'])
})

test('승인하는 사이 허용이 풀리거나 접속 대상이 바뀌면 실행하지 않는다', async () => {
  for (const next of [[], [{ ...S[0], target: 'root@other:22' }]]) {
    const r = rig()
    const p = r.broker.run(req(), never)
    await tick()
    r.state.sessions = next
    r.broker.decide('r1', true)
    await assert.rejects(p, /바뀌었거나/)
    assert.deepEqual(r.execs, [])
  }
})

test('같은 세션의 명령은 앞 명령이 끝난 뒤에 승인을 묻는다', async () => {
  let finish = (): void => {}
  const r = rig({
    exec: () => new Promise((res) => (finish = () => res(OK)))
  })
  const a = r.broker.run(req('one'), never)
  const b = r.broker.run(req('two'), never)
  await tick()
  assert.deepEqual(
    r.list().map((x) => x.command),
    ['one']
  )
  r.broker.decide('r1', true)
  await tick()
  assert.deepEqual(r.list(), [])
  finish()
  await a
  await tick()
  assert.deepEqual(
    r.list().map((x) => x.command),
    ['two']
  )
  r.broker.decide('r2', false)
  await assert.rejects(b, /거부/)
})

test('cancelAll: 대기 중인 승인과 실행 중인 명령에 모두 취소가 전달된다', async () => {
  let seen: AbortSignal | undefined
  const r = rig({
    exec: (_id, _c, o) => {
      seen = o.signal
      return new Promise((_, rej) =>
        o.signal.addEventListener('abort', () => rej(new Error('stopped')))
      )
    }
  })
  const running = r.broker.run(req(), never)
  await tick()
  r.broker.decide('r1', true)
  await tick()
  const waiting = r.broker.run(req('ls', 'id-2'), never)
  await tick()
  r.broker.cancelAll('id-2')
  await assert.rejects(waiting, /취소/)
  assert.equal(seen?.aborted, false)
  r.broker.cancelAll()
  await assert.rejects(running, /stopped/)
})

test('명령 검사: 보이지 않는 글자·제어 문자·빈 명령·너무 긴 명령은 거부, 한글과 여러 줄은 허용', () => {
  for (const bad of ['', '  \n', 'ls\x1b[2K', 'ls\r rm', 'ls\x00', 'a‮b', 'a​b', 'a b'])
    assert.throws(() => cleanCommand(bad), JSON.stringify(bad))
  assert.throws(() => cleanCommand('a'.repeat(8001)))
  assert.equal(cleanCommand('echo 안녕 😀\r\n\tls'), 'echo 안녕 😀\n\tls')
})

// ───── 프로토콜 ─────
const deps = (over: Partial<McpDeps> = {}): McpDeps => ({
  version: '9.9.9',
  listSessions: () => S,
  runCommand: async ({ command, timeoutSec }) => `ran ${command} ${timeoutSec}`,
  ...over
})
type AnyResult = { result?: Record<string, unknown>; error?: { code: number } }
const rpc = async (d: McpDeps, method: string, params?: unknown): Promise<AnyResult> =>
  (await createMcpProtocol(d).handle(
    { jsonrpc: '2.0', id: 1, method, params },
    { signal: never }
  )) as AnyResult

test('initialize: 아는 버전은 그대로, 모르는 버전은 최신으로 답한다', async () => {
  const old = await rpc(deps(), 'initialize', { protocolVersion: '2025-03-26' })
  assert.equal(old.result?.protocolVersion, '2025-03-26')
  const unknown = await rpc(deps(), 'initialize', { protocolVersion: '1999-01-01' })
  assert.equal(unknown.result?.protocolVersion, MCP_PROTOCOL_VERSIONS[0])
})

test('도구는 두 개뿐이고, 세션 목록에는 id 와 이름만 나간다 (주소·계정 없음)', async () => {
  const list = await rpc(deps(), 'tools/list')
  const names = (list.result?.tools as { name: string }[]).map((x) => x.name)
  assert.deepEqual(names, ['list_sessions', 'run_command'])
  const r = JSON.stringify(await rpc(deps(), 'tools/call', { name: 'list_sessions' }))
  assert.ok(r.includes('web-1') && r.includes('id-1'))
  assert.ok(!r.includes('deploy') && !r.includes('@') && !r.includes('target'))
})

test('run_command: 기본 시간, 잘못된 인자, 거부는 isError', async () => {
  const call = (args: unknown, d = deps()): Promise<AnyResult> =>
    rpc(d, 'tools/call', { name: 'run_command', arguments: args })
  const ok = await call({ session: 'web-1', command: 'ls' })
  assert.match(JSON.stringify(ok), /ran ls 60/)
  for (const bad of [
    {},
    { session: 'a' },
    { session: 1, command: 'ls' },
    { session: 'a', command: 'ls', timeout_seconds: 601 },
    { session: 'a', command: 'ls', timeout_seconds: '5' }
  ])
    assert.equal((await call(bad)).result?.isError, true, JSON.stringify(bad))
  const denied = await call(
    { session: 'a', command: 'ls' },
    deps({ runCommand: () => Promise.reject(new Error('nope')) })
  )
  assert.equal(denied.result?.isError, true)
})

test('모르는 메서드·도구, 배열·잘못된 메시지는 오류', async () => {
  assert.equal((await rpc(deps(), 'nope')).error?.code, -32601)
  assert.equal((await rpc(deps(), 'tools/call', { name: 'nope' })).error?.code, -32602)
  const p = createMcpProtocol(deps())
  for (const bad of [
    null,
    [],
    'x',
    { id: 1, method: 'ping' },
    { jsonrpc: '2.0', id: null, method: 'ping' }
  ])
    assert.equal(((await p.handle(bad, { signal: never })) as AnyResult).error?.code, -32600)
})

test('취소 알림은 같은 클라이언트의 같은 요청에만 적용된다', async () => {
  let signal: AbortSignal | undefined
  const p = createMcpProtocol(
    deps({
      runCommand: (_a, s) => {
        signal = s
        return new Promise((_, rej) => s.addEventListener('abort', () => rej(new Error('stopped'))))
      }
    })
  )
  const call = p.handle(
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'run_command', arguments: { session: 'a', command: 'ls' } }
    },
    { client: 'A', signal: never }
  )
  const cancel = (client: string, requestId: unknown): Promise<unknown> =>
    p.handle(
      { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } },
      { client, signal: never }
    )
  await cancel('B', 7)
  await cancel('A', '7')
  assert.equal(signal?.aborted, false)
  await cancel('A', 7)
  assert.equal(signal?.aborted, true)
  await call
})

// ───── HTTP ─────
interface Reply {
  status: number
  body: string
  headers: http.IncomingHttpHeaders
}
const send = (
  port: number,
  headers: Record<string, string>,
  body: string | undefined,
  opts: { method?: string; path?: string } = {}
): Promise<Reply> =>
  new Promise((resolve, reject) => {
    const r = http.request(
      {
        host: '127.0.0.1',
        port,
        agent: false, // 요청마다 새 연결
        method: opts.method ?? 'POST',
        path: opts.path ?? '/mcp',
        headers
      },
      (res) => {
        let s = ''
        res.setEncoding('utf8')
        res.on('data', (d) => (s += d))
        res.on('end', () => resolve({ status: res.statusCode!, body: s, headers: res.headers }))
        res.on('error', reject)
      }
    )
    r.on('error', reject)
    r.end(body)
  })
const PING = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
const AUTH = { Authorization: 'Bearer secret', 'Content-Type': 'application/json' }

test('HTTP: 토큰·Host·Origin·형식이 하나라도 틀리면 프로토콜까지 가지 않는다', async () => {
  let handled = 0
  const s = createMcpHttpServer({
    getToken: () => 'secret',
    protocol: {
      handle: async () => {
        handled++
        return { jsonrpc: '2.0', id: 1, result: {} }
      }
    }
  })
  const port = await s.start(0)
  try {
    const { Authorization, ...noAuth } = AUTH
    assert.ok(Authorization)
    assert.equal((await send(port, noAuth, PING)).status, 401)
    assert.equal((await send(port, { ...AUTH, Authorization: 'Bearer x' }, PING)).status, 401)
    assert.equal((await send(port, { ...AUTH, Authorization: 'secret' }, PING)).status, 401)
    assert.equal((await send(port, { ...AUTH, Host: 'evil.example.com' }, PING)).status, 403)
    assert.equal((await send(port, { ...AUTH, Host: `evil.com:${port}` }, PING)).status, 403)
    for (const Origin of ['https://evil.example.com', 'null', `http://127.0.0.1:${port}`])
      assert.equal((await send(port, { ...AUTH, Origin }, PING)).status, 403)
    assert.equal((await send(port, { ...AUTH, 'Content-Type': 'text/plain' }, PING)).status, 415)
    assert.equal((await send(port, AUTH, undefined, { method: 'GET' })).status, 405)
    assert.equal((await send(port, AUTH, PING, { path: '/' })).status, 404)
    assert.equal((await send(port, AUTH, '{')).status, 400)
    assert.equal((await send(port, AUTH, 'x'.repeat(300_000))).status, 413)
    assert.equal(handled, 0)
    const ok = await send(port, AUTH, PING)
    assert.equal(ok.status, 200)
    assert.equal(ok.headers['access-control-allow-origin'], undefined)
    assert.equal(handled, 1)
  } finally {
    await s.stop()
  }
})

test('HTTP: 127.0.0.1 에만 열고, 멈추면 포트가 닫힌다', async () => {
  const s = createMcpHttpServer({ getToken: () => 'secret', protocol: createMcpProtocol(deps()) })
  const port = await s.start(0)
  assert.equal((await send(port, AUTH, PING)).status, 200)
  await s.stop()
  assert.equal(s.port, undefined)
  await assert.rejects(send(port, AUTH, PING), /ECONNREFUSED/)
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'mcpHttp.ts'), 'utf8')
  assert.deepEqual(
    [...src.matchAll(/\.listen\(([^)]*?), \(/g)].map((m) => m[1]),
    ["want, '127.0.0.1'"]
  )
})

test('HTTP: 도구 호출은 SSE 로 열어 두고 진행 신호를 보낸 뒤 결과를 보낸다', async () => {
  const s = createMcpHttpServer({
    getToken: () => 'secret',
    keepAliveMs: 10,
    protocol: createMcpProtocol(
      deps({ runCommand: () => new Promise((r) => setTimeout(() => r('done!'), 60)) })
    )
  })
  const port = await s.start(0)
  try {
    const params = {
      name: 'run_command',
      arguments: { session: 'a', command: 'ls' },
      _meta: { progressToken: 'p1' }
    }
    const r = await send(
      port,
      { ...AUTH, Accept: 'application/json, text/event-stream' },
      JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params })
    )
    assert.equal(r.headers['content-type'], 'text/event-stream')
    const msgs = [...r.body.matchAll(/^data: (.*)$/gm)].map((m) => JSON.parse(m[1]))
    assert.equal(msgs[0].method, 'notifications/progress')
    assert.equal(msgs[0].params.progressToken, 'p1')
    assert.equal(msgs.at(-1).id, 5)
    assert.match(JSON.stringify(msgs.at(-1)), /done!/)
  } finally {
    await s.stop()
  }
})

test('HTTP: 클라이언트가 연결을 끊거나 서버를 멈추면 진행 중인 요청이 취소된다', async () => {
  for (const how of ['client', 'stop'] as const) {
    let signal: AbortSignal | undefined
    const s = createMcpHttpServer({
      getToken: () => 'secret',
      protocol: createMcpProtocol(
        deps({
          runCommand: (_a, sig) => {
            signal = sig
            return new Promise((_, rej) => sig.addEventListener('abort', () => rej(new Error('x'))))
          }
        })
      )
    })
    const port = await s.start(0)
    const r = http.request({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: '/mcp',
      headers: { ...AUTH, Accept: 'text/event-stream' }
    })
    r.on('error', () => {})
    r.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'run_command', arguments: { session: 'a', command: 'ls' } }
      })
    )
    for (let i = 0; i < 100 && !signal; i++) await tick()
    assert.equal(signal?.aborted, false)
    if (how === 'client') r.destroy()
    else await s.stop()
    for (let i = 0; i < 100 && !signal?.aborted; i++) await tick()
    assert.equal(signal?.aborted, true, how)
    await s.stop()
  }
})

// ───── 정적 가드 ─────
test('MCP 코드는 복호화한 접속 정보를 읽지 않고, 토큰을 렌더러로 보내지 않는다', () => {
  const dir = path.join(import.meta.dirname, '..')
  for (const f of fs.readdirSync(dir).filter((x) => /^mcp\w*\.ts$/.test(x))) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8')
    assert.ok(!/getConnectInfo|encPassword|encPassphrase|keyPath/.test(s), f)
  }
  const mcp = fs.readFileSync(path.join(dir, 'mcp.ts'), 'utf8')
  const status = mcp.slice(
    mcp.indexOf('const status = '),
    mcp.indexOf("ipcMain.handle('mcp:status'")
  )
  assert.ok(status.length > 50 && !/token/i.test(status), 'status 에 토큰이 없어야 한다')
})
