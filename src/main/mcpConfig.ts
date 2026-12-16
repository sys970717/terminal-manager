// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
// MCP 연결 설정 (electron 비의존). 파일: <userData>/mcp.json
// - 기본은 꺼짐. 파일이 없거나 깨졌으면 꺼진 상태로 시작한다 (실수로 켜지지 않게).
// - 접속 토큰은 OS 암호화(safeStorage)한 값만 저장한다.
import { randomBytes } from 'crypto'

export const DEFAULT_MCP_PORT = 47821
export const MCP_PATH = '/mcp'

export interface McpConfig {
  enabled: boolean
  port: number
  /** 암호화한 토큰 (base64) */
  encToken?: string
  /** 실행을 허용한 세션 id */
  allowed: string[]
}

export const isValidPort = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1024 && v <= 65535

export function parseMcpConfig(text: string | undefined): McpConfig {
  const off: McpConfig = { enabled: false, port: DEFAULT_MCP_PORT, allowed: [] }
  if (!text) return off
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return off
  }
  if (!raw || typeof raw !== 'object') return off
  const r = raw as Record<string, unknown>
  return {
    enabled: r.enabled === true,
    port: isValidPort(r.port) ? r.port : DEFAULT_MCP_PORT,
    ...(typeof r.encToken === 'string' && r.encToken ? { encToken: r.encToken } : {}),
    allowed: Array.isArray(r.allowed)
      ? [...new Set(r.allowed.filter((x): x is string => typeof x === 'string'))]
      : []
  }
}

export const newMcpToken = (): string => `tm_${randomBytes(32).toString('base64url')}`

export const mcpUrl = (port: number): string => `http://127.0.0.1:${port}${MCP_PATH}`

/** MCP 클라이언트 설정 파일에 붙여 넣는 공통 형식 */
export function clientConfigJson(port: number, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        'terminal-manager': {
          type: 'http',
          url: mcpUrl(port),
          headers: { Authorization: `Bearer ${token}` }
        }
      }
    },
    null,
    2
  )
}
