// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search'
import '@xterm/xterm/css/xterm.css'
import { changeFontSize, getFontSize, useFontSize } from '../fontSize'
import {
  IS_MAC,
  isReconnectKey,
  isSearchKey,
  RECONNECT_KEY_LABEL,
  SEARCH_KEY_LABEL
} from '../platform'
import type { ConnState, UploadProgress } from '../../../shared/types'
import { errMsg } from '../errors'
import { termBus } from '../termBus'
import { formatBytes, shellQuote } from '../format'
import FilePanel from './FilePanel'
import { rich } from './rich'
import { useT } from '../i18n'

// 탭 하나가 쌓을 수 있는 스크롤백 줄 수. 메모리 상한의 핵심 값이다 (xterm 은 줄마다 셀 버퍼를 보관).
// 메모리 사용량을 줄이거나 늘리려면 이 값만 조정한다.
const SCROLLBACK = 10000

/** 검색 결과 강조 색 (#RRGGBB 형식만 받는다) */
const SEARCH_OPTS: ISearchOptions = {
  decorations: {
    matchBackground: '#4b5563',
    matchOverviewRuler: '#9ca3af',
    activeMatchBackground: '#b7791f',
    activeMatchColorOverviewRuler: '#f6ad55'
  }
}
/** Ctrl+휠: 이만큼 굴릴 때마다 글꼴을 1 바꾼다 (트랙패드는 작은 값이 여러 번 온다) */
const WHEEL_STEP = 50

export type TermTarget =
  | { kind: 'local'; shell?: string }
  /** mcp: MCP 명령만 실행하는 전용 탭 */
  | { kind: 'ssh'; sessionId: string; mcp?: boolean }

interface Props {
  target: TermTarget
  active: boolean
  /** 연결 상태가 바뀔 때 App(탭 표시)에 알림 */
  onState?: (state: ConnState) => void
  /** 파일 패널 열림 여부. 탭마다 따로이며 App 이 메모리에만 보관한다 (새 탭은 닫힌 채로 시작) */
  panelOpen: boolean
  onPanelChange: (open: boolean) => void
  /** 값이 바뀌면 끊긴 탭을 다시 연결한다 (MCP 전용 탭) */
  reconnectTick?: number
}

// 파일 패널 너비만 모든 SSH 탭이 같이 쓴다 (마지막 값을 기억). 열림 여부는 탭별 state 라 저장하지 않는다
const PANEL_WIDTH_KEY = 'tm.filePanel.width'
const PANEL_MIN = 260
const lsGet = (k: string): string | null => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const lsSet = (k: string, v: string): void => {
  try {
    localStorage.setItem(k, v)
  } catch {
    // 저장 못 해도 동작에는 문제 없음
  }
}

/**
 * 탭 하나 = TerminalView 하나. 로컬 PTY 또는 SSH 셸을 xterm.js 로 그림.
 * SSH 면 오른쪽에 원격 파일 패널(FilePanel)을 열 수 있고, 파일 드롭 → 패널에서 보고 있는 폴더(없으면 home)로 업로드
 */
export default function TerminalView({
  target,
  active,
  onState,
  panelOpen,
  onPanelChange,
  reconnectTick = 0
}: Props): React.JSX.Element {
  const t = useT()
  const hostRef = useRef<HTMLDivElement>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const termIdRef = useRef<number | null>(null)
  const reconnectRef = useRef<() => void>(() => {})
  const onStateRef = useRef(onState)
  useEffect(() => {
    onStateRef.current = onState
  })

  const [conn, setConn] = useState<ConnState>('connecting')
  const [reason, setReason] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [upload, setUpload] = useState<UploadProgress | null>(null)
  const [termId, setTermId] = useState<number | null>(null) // FilePanel 에 넘기는 용도 (termIdRef 와 같은 값)
  const [panelWidth, setPanelWidth] = useState(() =>
    Math.max(PANEL_MIN, Number(lsGet(PANEL_WIDTH_KEY)) || 420)
  )
  const [remoteCwd, setRemoteCwd] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const fontSize = useFontSize()

  // 터미널 안 검색
  const searchRef = useRef<SearchAddon | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  /** 검색 중에는 찾은 글자가 선택되므로, 선택 자동 복사를 멈춘다 (클립보드를 덮어쓰지 않게) */
  const searchingRef = useRef(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ index: number; count: number } | null>(null)

  const isSsh = target.kind === 'ssh'
  const targetKey =
    target.kind === 'ssh' ? `ssh:${target.sessionId}` : `local:${target.shell ?? ''}`

  useEffect(() => {
    const host = hostRef.current!
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: 'Consolas, "D2Coding", "Cascadia Mono", monospace',
      fontSize: getFontSize(),
      scrollback: SCROLLBACK,
      theme: { background: '#1e1e1e' },
      allowProposedApi: true // 검색 결과 강조(decorations)에 필요
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    const search = new SearchAddon()
    term.loadAddon(search)
    searchRef.current = search
    const resultsSub = search.onDidChangeResults(({ resultIndex, resultCount }) =>
      setResults({ index: resultIndex, count: resultCount })
    )
    term.open(host)
    fit.fit()
    termRef.current = term
    fitRef.current = fit

    let disposed = false // StrictMode 이중 마운트 / 빠른 탭 닫기 대비
    const api = window.api.term

    // term:data/exit 는 앱 전체에서 한 번만 구독(termBus)하고 termId 로 분배된다.
    // connectSsh 응답(termId)보다 이벤트가 먼저 도착해도 버스가 bind 시점에 순서대로 재생한다.
    let starting = false

    // 'error' 는 이후의 일반 종료('closed')로 덮어쓰지 않는다 (오류 사유를 탭에 계속 보여주기 위해)
    let state: ConnState = 'connecting'
    const setState = (next: ConnState): void => {
      if (state === 'error' && next === 'closed') return
      state = next
      setConn(next)
      onStateRef.current?.(next)
    }
    const setTid = (v: number | null): void => {
      termIdRef.current = v
      setTermId(v)
    }
    const fail = (msg: string): void => {
      setTid(null)
      setReason(msg)
      setState('error')
    }

    const slot = termBus(api).open({
      onData: (data) => term.write(data),
      onExit: (code, exitReason) => {
        if (target.kind === 'local')
          term.write(`\r\n\x1b[90m${t('term.processExited', { code })}\x1b[0m\r\n`)
        setTid(null)
        // reason 이 있으면 오류 종료
        if (exitReason) fail(exitReason)
        else setState('closed')
      }
    })
    const offProgress = api.onUploadProgress((p) => {
      if (p.termId !== termIdRef.current) return
      setUpload(p)
      // 업로드가 끝나면 파일 패널 목록 다시 읽기 (다운로드는 원격이 안 바뀌므로 필요 없음)
      if (p.state === 'done' && p.kind !== 'download') setRefreshTick((n) => n + 1)
    })

    const begin = (): void => {
      starting = true
      slot.begin()
      state = 'connecting'
      setReason('')
      setState('connecting')
      const startP =
        target.kind === 'ssh'
          ? api.connectSsh(target.sessionId, term.cols, term.rows, target.mcp)
          : api.spawnLocal({ shell: target.shell, cols: term.cols, rows: term.rows })
      startP.then(
        (id) => {
          if (disposed) return api.kill(id)
          setTid(id)
          starting = false
          setState('connected')
          slot.bind(id) // 응답 전에 도착한 이벤트는 여기서 재생된다
        },
        (err) => {
          starting = false
          slot.abort()
          if (disposed) return
          const msg = errMsg(err)
          term.write(`\r\n\x1b[31m${msg}\x1b[0m\r\n`)
          fail(msg)
        }
      )
    }
    // 재연결: 같은 sessionId 로 connectSsh 를 다시 호출해 새 termId 로 교체 (이전 화면 기록은 유지)
    reconnectRef.current = (): void => {
      if (termIdRef.current !== null || starting) return
      term.write(`\r\n\x1b[90m${t('term.reconnecting')}\x1b[0m\r\n`)
      begin()
      term.focus()
    }
    begin()

    // 선택하면 자동 복사, 우클릭 붙여넣기
    const selSub = term.onSelectionChange(() => {
      if (searchingRef.current) return
      const sel = term.getSelection()
      if (sel) navigator.clipboard.writeText(sel).catch(() => {})
    })
    const onContext = (e: MouseEvent): void => {
      e.preventDefault()
      navigator.clipboard.readText().then(
        (text) => text && term.paste(text),
        () => {}
      )
    }
    host.addEventListener('contextmenu', onContext)

    // Ctrl+휠 (macOS 는 Cmd+휠, 트랙패드 핀치도 ctrlKey 로 온다): 글꼴 크기. 스크롤로 넘기지 않는다
    let wheelAcc = 0
    const onWheel = (e: WheelEvent): void => {
      if (!(e.ctrlKey || (IS_MAC && e.metaKey))) return
      e.preventDefault()
      e.stopPropagation()
      wheelAcc += e.deltaY
      while (Math.abs(wheelAcc) >= WHEEL_STEP) {
        changeFontSize(wheelAcc > 0 ? -1 : 1)
        wheelAcc -= Math.sign(wheelAcc) * WHEEL_STEP
      }
    }
    host.addEventListener('wheel', onWheel, { capture: true, passive: false })

    const inputSub = term.onData((data) => {
      if (termIdRef.current !== null) api.write(termIdRef.current, data)
    })
    const resizeSub = term.onResize(({ cols, rows }) => {
      if (termIdRef.current !== null) api.resize(termIdRef.current, cols, rows)
    })

    const ro = new ResizeObserver(() => {
      if (host.offsetWidth > 0 && host.offsetHeight > 0) fit.fit() // 숨겨진 탭은 건너뜀
    })
    ro.observe(host)

    return () => {
      disposed = true
      ro.disconnect()
      host.removeEventListener('contextmenu', onContext)
      host.removeEventListener('wheel', onWheel, { capture: true })
      resultsSub.dispose()
      searchRef.current = null
      selSub.dispose()
      inputSub.dispose()
      resizeSub.dispose()
      slot.dispose()
      offProgress()
      if (termIdRef.current !== null) api.kill(termIdRef.current)
      termIdRef.current = null
      reconnectRef.current = () => {}
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey])

  useEffect(() => {
    if (!active) return
    const raf = requestAnimationFrame(() => {
      fitRef.current?.fit()
      termRef.current?.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [active])

  useEffect(() => {
    if (reconnectTick > 0) reconnectRef.current()
  }, [reconnectTick])

  // 글꼴 크기가 바뀌면 (모든 탭 공통) 글꼴을 바꾸고 칸 수를 다시 맞춘다. 숨겨진 탭은 보일 때 맞춘다
  useEffect(() => {
    const term = termRef.current
    if (!term || term.options.fontSize === fontSize) return
    term.options.fontSize = fontSize
    const host = hostRef.current
    if (host && host.offsetWidth > 0 && host.offsetHeight > 0) fitRef.current?.fit()
  }, [fontSize])

  // ───── 터미널 안 검색 ─────
  const openSearch = (): void => {
    searchingRef.current = true
    setSearchOpen(true)
    // 입력칸으로 커서를 옮기고 (select 만으로는 포커스가 옮겨지지 않는다), 이전 검색어가 있으면 다시 강조한다.
    // 단축키 핸들러가 예전 렌더의 함수를 들고 있을 수 있어 검색어는 state 가 아니라 입력칸에서 읽는다
    requestAnimationFrame(() => {
      const input = searchInputRef.current
      if (!input) return
      input.focus()
      input.select()
      if (input.value) find(input.value, false, true)
    })
  }
  const closeSearch = (): void => {
    searchingRef.current = false
    setSearchOpen(false)
    setResults(null)
    searchRef.current?.clearDecorations()
    termRef.current?.clearSelection()
    termRef.current?.focus()
  }
  const find = (q: string, back = false, incremental = false): void => {
    const s = searchRef.current
    if (!s) return
    if (!q) {
      s.clearDecorations()
      setResults(null)
      return
    }
    if (back) s.findPrevious(q, SEARCH_OPTS)
    else s.findNext(q, { ...SEARCH_OPTS, incremental })
  }

  // 이 탭이 보일 때만: 검색 단축키, 끊긴 SSH 탭의 다시 연결 단축키
  const exitedNow = conn === 'error' || conn === 'closed'
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (isSearchKey(e)) {
        e.preventDefault()
        e.stopPropagation()
        openSearch()
      } else if (isSsh && exitedNow && isReconnectKey(e)) {
        // 연결 중에는 가로채지 않는다 (셸로 그대로 간다)
        e.preventDefault()
        e.stopPropagation()
        reconnectRef.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
    // openSearch 는 ref 와 state setter 만 써서 예전 렌더의 것을 불러도 같다 (매 렌더 리스너를 다시 달지 않으려고 뺐다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, isSsh, exitedNow])

  // 완료/오류 메시지는 잠시 뒤 자동으로 숨김
  useEffect(() => {
    if (!upload || upload.state === 'running') return
    // 오류와 다운로드 완료("폴더 열기" 버튼)는 조금 더 오래 보여준다
    const long = upload.state === 'error' || upload.kind === 'download'
    const timer = setTimeout(() => setUpload(null), long ? 10000 : 5000)
    return () => clearTimeout(timer)
  }, [upload])

  const exited = conn === 'error' || conn === 'closed'
  const canUpload = isSsh && conn === 'connected'
  const isDownload = upload?.kind === 'download'

  const onDragOver = (e: React.DragEvent): void => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = canUpload ? 'copy' : 'none'
    setDragOver(true)
  }

  const startUpload = (paths: string[], remoteDir?: string): void => {
    const id = termIdRef.current
    if (!canUpload || id === null || paths.length === 0) return
    setUpload({
      termId: id,
      file: '',
      fileIndex: 0,
      fileCount: paths.length,
      transferred: 0,
      total: 0,
      state: 'running'
    })
    window.api.term.upload(id, paths, remoteDir).catch((err: Error) =>
      setUpload({
        termId: id,
        file: '',
        fileIndex: 0,
        fileCount: 0,
        transferred: 0,
        total: 0,
        state: 'error',
        message: err.message
      })
    )
  }

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    setDragOver(false)
    const paths = [...e.dataTransfer.files].map((f) => window.api.getPathForFile(f)).filter(Boolean)
    startUpload(paths, remoteCwd ?? undefined)
    termRef.current?.focus()
  }

  const togglePanel = (open: boolean): void => {
    onPanelChange(open)
    if (!open) requestAnimationFrame(() => termRef.current?.focus())
  }

  // 터미널과 파일 패널 사이 경계를 끌어서 너비 조절
  const startResize = (e: React.PointerEvent): void => {
    e.preventDefault()
    const x0 = e.clientX
    const w0 = panelWidth
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const max = (): number => Math.max(PANEL_MIN, window.innerWidth - 480)
    let w = w0
    const move = (ev: PointerEvent): void => {
      w = Math.min(max(), Math.max(PANEL_MIN, w0 + (x0 - ev.clientX)))
      setPanelWidth(w)
    }
    const up = (): void => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      lsSet(PANEL_WIDTH_KEY, String(Math.round(w)))
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  const cdTerminal = (path: string): void => {
    const id = termIdRef.current
    if (id === null) return
    window.api.term.write(id, `cd -- ${shellQuote(path)}\r`)
    termRef.current?.focus()
  }

  const showPanel = isSsh && panelOpen

  return (
    <div className="terminal-pane" style={{ display: active ? 'flex' : 'none' }}>
      <div
        className="term-area"
        onDragOver={onDragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false)
        }}
        onDrop={onDrop}
      >
        <div ref={hostRef} className="terminal-host" />

        {searchOpen && (
          <div className="term-search" role="search">
            <input
              ref={searchInputRef}
              value={query}
              placeholder={t('search.placeholder')}
              aria-label={t('search.placeholder')}
              title={`${t('search.placeholder')} (${SEARCH_KEY_LABEL})`}
              onChange={(e) => {
                setQuery(e.target.value)
                find(e.target.value, false, true)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  find(query, e.shiftKey)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  closeSearch()
                }
              }}
            />
            <span className="term-search-count">
              {query && results
                ? results.count === 0
                  ? t('search.none')
                  : results.index < 0
                    ? t('search.many', { n: results.count })
                    : `${results.index + 1}/${results.count}`
                : ''}
            </span>
            <button
              type="button"
              title={t('search.prev')}
              aria-label={t('search.prev')}
              onClick={() => find(query, true)}
            >
              ↑
            </button>
            <button
              type="button"
              title={t('search.next')}
              aria-label={t('search.next')}
              onClick={() => find(query)}
            >
              ↓
            </button>
            <button
              type="button"
              title={t('search.close')}
              aria-label={t('search.close')}
              onClick={closeSearch}
            >
              ×
            </button>
          </div>
        )}

        {dragOver && (
          <div className={`drop-overlay ${canUpload ? '' : 'disabled'}`}>
            {canUpload ? (
              <>
                <div className="drop-title">{t('upload.dropHere')}</div>
                <div className="drop-sub">
                  {remoteCwd
                    ? rich(t('upload.dropToDir'), { dir: <b>{remoteCwd}</b> })
                    : t('upload.dropToHome')}
                </div>
              </>
            ) : (
              <div className="drop-title">
                {isSsh ? t('upload.tabDisconnected') : t('upload.sshOnly')}
              </div>
            )}
          </div>
        )}

        {upload && (
          <div className={`upload-toast ${upload.state} ${upload.kind ?? 'upload'}`}>
            {upload.state === 'running' && (
              <>
                <div>
                  {isDownload ? t('download.running') : t('upload.running')}{' '}
                  {upload.fileCount > 1 && `(${upload.fileIndex + 1}/${upload.fileCount}) `}
                  <b>{upload.file || t('upload.preparing')}</b>
                </div>
                {upload.total > 0 && (
                  <>
                    <div className="progress">
                      <div style={{ width: `${(upload.transferred / upload.total) * 100}%` }} />
                    </div>
                    <div className="upload-meta">
                      {formatBytes(upload.transferred)} / {formatBytes(upload.total)}
                    </div>
                  </>
                )}
              </>
            )}
            {upload.state === 'done' && upload.kind !== 'download' && (
              <div>
                {rich(
                  upload.fileCount === 1
                    ? t('upload.done1')
                    : t('upload.done', { n: upload.fileCount }),
                  { dir: <b>{upload.remoteDir}</b> }
                )}
              </div>
            )}
            {upload.state === 'done' && upload.kind === 'download' && (
              <div className="download-done">
                <span>
                  {rich(
                    upload.fileCount === 1
                      ? t('download.done1')
                      : t('download.done', { n: upload.fileCount }),
                    { dir: <b>{upload.localDir}</b> }
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (termIdRef.current !== null)
                      window.api.term.openDownloads(termIdRef.current).catch(() => {})
                  }}
                >
                  {t('download.openFolder')}
                </button>
              </div>
            )}
            {upload.state === 'cancelled' && (
              <div>{isDownload ? t('download.cancelled') : t('upload.cancelled')}</div>
            )}
            {upload.state === 'error' && (
              <div>
                {t(isDownload ? 'download.failed' : 'upload.failed', {
                  msg: errMsg(upload.message ?? '')
                })}
              </div>
            )}
          </div>
        )}

        {exited && isSsh && (
          <div className={`reconnect-bar ${conn}`} role={conn === 'error' ? 'alert' : 'status'}>
            <span className="reconnect-msg">
              {conn === 'error' ? reason || t('term.connectFailed') : t('term.disconnected')}
            </span>
            <button
              type="button"
              onClick={() => reconnectRef.current()}
              title={`${t('term.reconnect')} (${RECONNECT_KEY_LABEL})`}
              autoFocus
            >
              {t('term.reconnect')} <kbd>{RECONNECT_KEY_LABEL}</kbd>
            </button>
          </div>
        )}
      </div>

      {isSsh && !panelOpen && (
        <button
          type="button"
          className="fp-strip"
          title={t('files.openPanel')}
          onClick={() => togglePanel(true)}
        >
          📁<span>{t('files.strip')}</span>
        </button>
      )}
      {isSsh && (
        <>
          {showPanel && <div className="fp-splitter" onPointerDown={startResize} />}
          <div
            className="fp-wrap"
            style={{ width: panelWidth, display: showPanel ? 'flex' : 'none' }}
          >
            <FilePanel
              termId={termId}
              online={canUpload && termId !== null}
              open={showPanel && active}
              refreshTick={refreshTick}
              onCwd={setRemoteCwd}
              onUpload={startUpload}
              onCdTerminal={cdTerminal}
              onClose={() => togglePanel(false)}
            />
          </div>
        </>
      )}
    </div>
  )
}
