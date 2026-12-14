// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
/**
 * 세션 내보내기 / 가져오기 / ~/.ssh/config 읽기 (순수 로직, electron 을 import 하지 않는다).
 * - 내보내기 파일에는 비밀번호·키 암호를 넣지 않는다. (암호문도 넣지 않는다: 이 PC 의 OS 계정에서만 풀린다)
 * - 가져오는 파일은 믿을 수 없는 입력으로 보고, 세션마다 저장할 때와 같은 검증을 거친다. 틀린 항목은 건너뛴다.
 */
import { join } from 'path'
import type { AuthType, Folder } from '../shared/types'
import { validateSessionInput } from './validate.ts'
import { t } from './i18n.ts'

export const EXPORT_FORMAT = 'terminal-manager.sessions'
/** 가져오기 상한. 이보다 크면 잘못된 파일로 본다 */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024
export const MAX_IMPORT_ITEMS = 10_000

export interface TransferSession {
  name: string
  folderId: string | null
  host: string
  port: number
  username: string
  authType: AuthType
  keyPath?: string
}

export interface TransferTree {
  folders: Folder[]
  sessions: TransferSession[]
}

export interface ExportFile extends TransferTree {
  format: typeof EXPORT_FORMAT
  version: 1
  exportedAt: string
}

/** 저장소 내용 → 내보내기 파일. 비밀값 필드는 복사하지 않는다 (필드를 하나씩 골라 담는다) */
export function buildExport(
  st: { folders: Folder[]; sessions: TransferSession[] },
  now: Date
): ExportFile {
  return {
    format: EXPORT_FORMAT,
    version: 1,
    exportedAt: now.toISOString(),
    folders: st.folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId })),
    sessions: st.sessions.map((s) => ({
      name: s.name,
      folderId: s.folderId,
      host: s.host,
      port: s.port,
      username: s.username,
      authType: s.authType,
      ...(s.authType === 'key' && s.keyPath ? { keyPath: s.keyPath } : {})
    }))
  }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** 세션 하나를 검증한다. 통과하면 정리된 값, 아니면 undefined */
function cleanSession(raw: unknown, folderIds: ReadonlySet<string>): TransferSession | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const authType = r.authType === 'key' ? 'key' : r.authType === 'password' ? 'password' : undefined
  const keyPath = authType === 'key' ? str(r.keyPath)?.trim() : undefined
  const s: TransferSession = {
    name: str(r.name)?.trim() ?? '',
    folderId: str(r.folderId) ?? null,
    host: str(r.host)?.trim() ?? '',
    port: typeof r.port === 'number' ? r.port : Number(r.port),
    username: str(r.username)?.trim() ?? '',
    authType: authType as AuthType,
    ...(keyPath ? { keyPath } : {})
  }
  if (validateSessionInput(s)) return undefined
  if (s.folderId !== null && !folderIds.has(s.folderId)) s.folderId = null
  return s
}

/**
 * 내보내기 파일 → 가져올 목록. 형식이 아니면 현재 언어의 오류로 던진다.
 * 폴더는 이름이 없거나 id 가 겹치면 빼고, 부모가 없거나 순환하면 가져오는 폴더 바로 아래로 올린다.
 */
export function parseImportFile(text: string): { tree: TransferTree; skipped: number } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(t('import.invalidFile'))
  }
  const p = parsed as Partial<ExportFile> | null
  if (
    !p ||
    typeof p !== 'object' ||
    p.format !== EXPORT_FORMAT ||
    !Array.isArray(p.sessions) ||
    (p.folders !== undefined && !Array.isArray(p.folders))
  )
    throw new Error(t('import.invalidFile'))
  const rawFolders: unknown[] = p.folders ?? []
  if (rawFolders.length + p.sessions.length > MAX_IMPORT_ITEMS)
    throw new Error(t('import.tooMany', { max: MAX_IMPORT_ITEMS }))

  const folders: Folder[] = []
  const ids = new Set<string>()
  for (const f of rawFolders) {
    const r = (f ?? {}) as Record<string, unknown>
    const id = str(r.id)
    const name = str(r.name)?.trim()
    if (!id || !name || ids.has(id)) continue
    ids.add(id)
    folders.push({ id, name, parentId: str(r.parentId) ?? null })
  }
  const byId = new Map(folders.map((f) => [f.id, f]))
  for (const f of folders) {
    if (f.parentId !== null && !byId.has(f.parentId)) f.parentId = null
  }
  // 순환(A → B → A) 끊기: 조상을 따라가다 자기를 다시 만나면 그 폴더를 맨 위로 올린다
  for (const f of folders) {
    const seen = new Set<string>([f.id])
    let cur = f.parentId
    while (cur !== null) {
      if (seen.has(cur)) {
        f.parentId = null
        break
      }
      seen.add(cur)
      cur = byId.get(cur)?.parentId ?? null
    }
  }

  const sessions: TransferSession[] = []
  let skipped = 0
  for (const raw of p.sessions) {
    const s = cleanSession(raw, ids)
    if (s) sessions.push(s)
    else skipped++
  }
  return { tree: { folders, sessions }, skipped }
}

// ───────────────────────── ~/.ssh/config ─────────────────────────

interface ConfigBlock {
  /** 비어 있으면 첫 Host 앞의 전역 설정 (모든 호스트에 적용) */
  patterns: string[]
  /** Match 블록은 조건을 해석하지 않으므로 어느 호스트에도 적용하지 않는다 */
  match?: boolean
  opts: [key: string, value: string][]
}

/** 공백으로 나누되 "따옴표 안"은 한 덩어리로 본다 */
function splitArgs(s: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) out.push(m[1] ?? m[2])
  return out
}

function globMatch(pattern: string, value: string): boolean {
  const re = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${re}$`, 'i').test(value)
}

/** ssh_config 의 Host 규칙: 긍정 패턴 하나라도 맞고, 부정(!) 패턴은 하나도 맞지 않아야 한다 */
function hostMatches(alias: string, patterns: string[]): boolean {
  let hit = false
  for (const p of patterns) {
    if (p.startsWith('!')) {
      if (globMatch(p.slice(1), alias)) return false
    } else if (globMatch(p, alias)) hit = true
  }
  return hit
}

const isConcrete = (p: string): boolean => !p.startsWith('!') && !/[*?]/.test(p)

export interface SshConfigResult {
  tree: TransferTree
  /** 점프 호스트(ProxyJump / ProxyCommand)를 거쳐야 해서 건너뛴 Host 수 */
  skippedProxy: number
  /** 호스트 이름이나 포트가 올바르지 않아 건너뛴 Host 수 */
  skippedInvalid: number
}

/**
 * ~/.ssh/config 를 세션 목록으로 바꾼다. 와일드카드(*, ?)가 없는 Host 이름 하나가 세션 하나다.
 * 값은 ssh 와 같은 규칙으로 정한다: 위에서부터 처음 나온 값이 이기고, `Host *` 같은 블록의 값도 적용된다.
 * IdentityFile 이 있으면 키 방식, 없으면 비밀번호 방식(접속할 때 입력)으로 만든다.
 * Include 와 Match 는 해석하지 않는다.
 */
export function parseSshConfig(
  text: string,
  env: { home: string; defaultUser: string }
): SshConfigResult {
  const blocks: ConfigBlock[] = [{ patterns: [], opts: [] }]
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(\S+?)(?:\s*=\s*|\s+)(.*)$/.exec(line)
    if (!m) continue
    const key = m[1].toLowerCase()
    const value = m[2].trim()
    if (key === 'host') blocks.push({ patterns: splitArgs(value), opts: [] })
    else if (key === 'match') blocks.push({ patterns: [], match: true, opts: [] })
    else blocks[blocks.length - 1].opts.push([key, splitArgs(value)[0] ?? ''])
  }

  const aliases: string[] = []
  for (const b of blocks)
    for (const p of b.patterns) if (isConcrete(p) && !aliases.includes(p)) aliases.push(p)

  const sessions: TransferSession[] = []
  let skippedProxy = 0
  let skippedInvalid = 0
  for (const alias of aliases) {
    const o = new Map<string, string>()
    for (const b of blocks) {
      if (b.match) continue
      if (b.patterns.length > 0 && !hostMatches(alias, b.patterns)) continue
      for (const [k, v] of b.opts) if (!o.has(k)) o.set(k, v)
    }
    const proxy = o.get('proxyjump') ?? o.get('proxycommand')
    if (proxy && proxy.toLowerCase() !== 'none') {
      skippedProxy++
      continue
    }
    const host = (o.get('hostname') ?? alias).replace(/%h/g, alias)
    const username = o.get('user') ?? env.defaultUser
    const tokens = (p: string): string =>
      p
        .replace(/%d/g, env.home)
        .replace(/%u/g, env.defaultUser)
        .replace(/%r/g, username)
        .replace(/%h/g, host)
    const idFile = o.get('identityfile')
    const keyPath = idFile
      ? tokens(idFile.startsWith('~') ? join(env.home, idFile.slice(1)) : idFile)
      : undefined
    const s: TransferSession = {
      name: alias,
      folderId: null,
      host,
      port: o.has('port') ? Number(o.get('port')) : 22,
      username,
      authType: keyPath ? 'key' : 'password',
      ...(keyPath ? { keyPath } : {})
    }
    if (validateSessionInput(s)) skippedInvalid++
    else sessions.push(s)
  }
  return { tree: { folders: [], sessions }, skippedProxy, skippedInvalid }
}
