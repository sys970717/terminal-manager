// 세션 내보내기 / 가져오기 / ~/.ssh/config 읽기. 실행: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  buildExport,
  EXPORT_FORMAT,
  MAX_IMPORT_ITEMS,
  parseImportFile,
  parseSshConfig,
  type TransferSession
} from '../sessionTransfer.ts'

const sess = (over: Partial<TransferSession> = {}): TransferSession => ({
  name: 'web',
  folderId: null,
  host: '10.0.0.5',
  port: 22,
  username: 'ubuntu',
  authType: 'password',
  ...over
})

const fileOf = (o: Record<string, unknown>): string =>
  JSON.stringify({ format: EXPORT_FORMAT, version: 1, exportedAt: 'x', folders: [], ...o })

// ───────────── 내보내기 ─────────────

test('내보내기 파일에는 비밀번호·암호문·id 가 없고, keyPath 는 키 방식일 때만 들어간다', () => {
  const stored = [
    { ...sess({ name: 'a' }), id: 's1', encPassword: 'ENC-PW', hasPassword: true },
    {
      ...sess({ name: 'b', authType: 'key', keyPath: 'C:/k/b.pem' }),
      id: 's2',
      encPassphrase: 'ENC-PP'
    },
    { ...sess({ name: 'c', authType: 'password', keyPath: 'C:/stale.pem' }), id: 's3' }
  ]
  const out = buildExport(
    { folders: [{ id: 'f1', name: 'dev', parentId: null }], sessions: stored },
    new Date(0)
  )
  const text = JSON.stringify(out)
  for (const bad of ['ENC-PW', 'ENC-PP', 'encPassword', 'hasPassword', '"s1"', 'stale.pem'])
    assert.ok(!text.includes(bad), `${bad} 가 들어 있으면 안 된다`)
  assert.equal(out.format, EXPORT_FORMAT)
  assert.equal(out.sessions[1].keyPath, 'C:/k/b.pem')
  assert.deepEqual(out.folders, [{ id: 'f1', name: 'dev', parentId: null }])
})

test('내보낸 파일을 그대로 가져오면 폴더 구조와 세션이 같다', () => {
  const folders = [
    { id: 'f1', name: 'dev', parentId: null },
    { id: 'f2', name: 'api', parentId: 'f1' }
  ]
  const sessions = [
    sess({ name: 'a', folderId: 'f2' }),
    sess({ name: 'b', authType: 'key', keyPath: '/k.pem', port: 2222 })
  ]
  const text = JSON.stringify(buildExport({ folders, sessions }, new Date()))
  const { tree, skipped } = parseImportFile(text)
  assert.equal(skipped, 0)
  assert.deepEqual(tree.folders, folders)
  assert.deepEqual(tree.sessions, sessions)
})

// ───────────── 가져오기 검증 ─────────────

test('JSON 이 아니거나 형식 표시가 다르면 거부한다', () => {
  for (const text of [
    'not json',
    '[]',
    'null',
    JSON.stringify({ sessions: [] }), // format 없음
    JSON.stringify({ format: 'other', sessions: [] }),
    JSON.stringify({ format: EXPORT_FORMAT, sessions: {} }),
    JSON.stringify({ format: EXPORT_FORMAT, sessions: [], folders: 'x' })
  ])
    assert.throws(() => parseImportFile(text), /세션 파일이 아닙니다/, text)
})

test('잘못된 세션(호스트·포트·이름·계정·인증 방식)은 건너뛰고 수를 센다', () => {
  const { tree, skipped } = parseImportFile(
    fileOf({
      sessions: [
        sess({ name: 'ok' }),
        sess({ name: '' }),
        sess({ host: 'bad host!' }),
        sess({ host: '999.1.1.1' }),
        sess({ port: 70000 }),
        sess({ username: ' ' }),
        { ...sess(), authType: 'agent' },
        sess({ authType: 'key' }), // 키 방식인데 경로 없음
        null,
        'x'
      ]
    })
  )
  assert.equal(tree.sessions.length, 1)
  assert.equal(tree.sessions[0].name, 'ok')
  assert.equal(skipped, 9)
})

test('문자열 포트는 숫자로, 앞뒤 공백은 지운다', () => {
  const { tree } = parseImportFile(
    fileOf({ sessions: [{ ...sess(), name: ' a ', host: ' h.example.com ', port: '2200' }] })
  )
  assert.deepEqual(tree.sessions[0], sess({ name: 'a', host: 'h.example.com', port: 2200 }))
})

test('폴더: 이름 없음·id 중복은 빼고, 없는 부모와 순환은 맨 위로, 없는 폴더의 세션도 맨 위로', () => {
  const { tree } = parseImportFile(
    fileOf({
      folders: [
        { id: 'a', name: 'A', parentId: 'b' },
        { id: 'b', name: 'B', parentId: 'a' }, // a ↔ b 순환
        { id: 'c', name: 'C', parentId: 'zzz' }, // 없는 부모
        { id: 'c', name: 'C2', parentId: null }, // id 중복
        { id: 'd', name: '  ', parentId: null } // 이름 없음
      ],
      sessions: [sess({ folderId: 'c' }), sess({ folderId: 'gone' })]
    })
  )
  assert.deepEqual(
    tree.folders.map((f) => f.id),
    ['a', 'b', 'c']
  )
  const parent = Object.fromEntries(tree.folders.map((f) => [f.id, f.parentId]))
  assert.equal(parent.c, null)
  // 순환은 둘 중 하나가 맨 위로 올라가 끊긴다
  assert.ok(parent.a === null || parent.b === null)
  assert.deepEqual(
    tree.sessions.map((s) => s.folderId),
    ['c', null]
  )
})

test(`항목이 ${MAX_IMPORT_ITEMS}개를 넘으면 거부한다`, () => {
  const sessions = Array.from({ length: MAX_IMPORT_ITEMS + 1 }, () => sess())
  assert.throws(() => parseImportFile(fileOf({ sessions })), /너무 많습니다/)
})

// ───────────── ~/.ssh/config ─────────────

const env = { home: '/home/me', defaultUser: 'me' }

test('~/.ssh/config: HostName·User·Port·IdentityFile(~ 펼침)을 세션으로 바꾼다', () => {
  const { tree, skippedProxy, skippedInvalid } = parseSshConfig(
    [
      '# 주석',
      'Host web',
      '  HostName 10.0.0.5',
      '  User ubuntu',
      '  Port 2222',
      '  IdentityFile ~/.ssh/web.pem',
      '',
      'Host db',
      '  HostName db.example.com'
    ].join('\n'),
    env
  )
  assert.equal(skippedProxy, 0)
  assert.equal(skippedInvalid, 0)
  assert.deepEqual(tree.sessions, [
    {
      name: 'web',
      folderId: null,
      host: '10.0.0.5',
      port: 2222,
      username: 'ubuntu',
      authType: 'key',
      keyPath: join('/home/me', '/.ssh/web.pem')
    },
    {
      name: 'db',
      folderId: null,
      host: 'db.example.com',
      port: 22,
      username: 'me', // User 가 없으면 OS 계정
      authType: 'password' // IdentityFile 이 없으면 비밀번호 방식 (접속할 때 입력)
    }
  ])
})

test('~/.ssh/config: Host * 의 값도 적용되고, 위에서 처음 나온 값이 이긴다', () => {
  const { tree } = parseSshConfig(
    [
      'User global-first',
      'Host app',
      '  HostName app.example.com',
      'Host api',
      '  HostName api.example.com',
      '  User api-user',
      'Host *',
      '  User star',
      '  Port 2200'
    ].join('\n'),
    env
  )
  const by = Object.fromEntries(tree.sessions.map((s) => [s.name, s]))
  assert.equal(by.app.username, 'global-first') // 첫 Host 앞의 전역 값이 먼저
  assert.equal(by.api.username, 'global-first')
  assert.equal(by.app.port, 2200)
  // 와일드카드 Host 는 세션이 되지 않는다
  assert.deepEqual(Object.keys(by).sort(), ['api', 'app'])
})

test('~/.ssh/config: 여러 이름, key=value, 따옴표, 부정 패턴, %h, 대소문자 무시', () => {
  const { tree } = parseSshConfig(
    [
      'host a1 a2',
      '  hostname=%h.example.com',
      '  IDENTITYFILE "/keys/my key.pem"',
      'Host * !a2',
      '  Port 2022'
    ].join('\n'),
    env
  )
  const by = Object.fromEntries(tree.sessions.map((s) => [s.name, s]))
  assert.equal(by.a1.host, 'a1.example.com')
  assert.equal(by.a2.host, 'a2.example.com')
  assert.equal(by.a1.keyPath, '/keys/my key.pem')
  assert.equal(by.a1.port, 2022)
  assert.equal(by.a2.port, 22) // !a2 라서 Host * 블록이 적용되지 않는다
})

test('~/.ssh/config: ProxyJump/ProxyCommand 는 건너뛰고(none 은 예외), 잘못된 값은 따로 센다', () => {
  const r = parseSshConfig(
    [
      'Host inner',
      '  HostName 10.1.0.5',
      '  ProxyJump bastion',
      'Host inner2',
      '  ProxyCommand ssh -W %h:%p bastion',
      'Host direct',
      '  HostName 10.1.0.9',
      '  ProxyJump none',
      'Host badport',
      '  Port 99999',
      'Match host x',
      '  User ignored'
    ].join('\n'),
    env
  )
  assert.equal(r.skippedProxy, 2)
  assert.equal(r.skippedInvalid, 1)
  assert.deepEqual(
    r.tree.sessions.map((s) => [s.name, s.username]),
    [['direct', 'me']] // Match 블록 값은 적용하지 않는다
  )
})

test('~/.ssh/config: 비어 있거나 와일드카드만 있으면 세션이 없다', () => {
  assert.equal(parseSshConfig('', env).tree.sessions.length, 0)
  assert.equal(parseSshConfig('Host *\n  User x\n', env).tree.sessions.length, 0)
})
