// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
import { useEffect, useState } from 'react'
import { Modal } from './Modal'
import { errMsg } from '../errors'
import { useT } from '../i18n'
import { byName } from '../treeUtils'
import type { McpApproval, McpStatus, SessionTree } from '../../../shared/types'

/** MCP 연결 설정: 켜기, 허용할 세션, 접속 설정 복사 */
export function McpDialog({
  tree,
  onClose,
  onNotify,
  onRunning
}: {
  tree: SessionTree
  onClose: () => void
  onNotify: (msg: string) => void
  /** 연결이 실제로 열려 있는지 (탭 줄 버튼 표시용) */
  onRunning: (on: boolean) => void
}): React.JSX.Element {
  const t = useT()
  const api = window.api.mcp
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [port, setPort] = useState('')
  const [error, setError] = useState('')

  const show = (s: McpStatus): void => {
    setStatus(s)
    setPort(String(s.port))
    onRunning(s.running)
  }
  useEffect(() => {
    window.api.mcp.status().then(show, (e) => setError(errMsg(e)))
    // 열릴 때 한 번만 읽는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const run = (p: Promise<McpStatus | void>, done?: string): void => {
    setError('')
    p.then(
      (s) => {
        if (s) show(s)
        if (done) onNotify(done)
      },
      (e) => setError(errMsg(e))
    )
  }

  const folderPath = (id: string | null): string => {
    const names: string[] = []
    for (let cur = id; cur;) {
      const f = tree.folders.find((x) => x.id === cur)
      if (!f) break
      names.unshift(f.name)
      cur = f.parentId
    }
    return names.join(' / ')
  }

  const message = error || status?.error
  return (
    <Modal title={t('mcp.title')} onClose={onClose} width={520}>
      <p className="modal-message">{t('mcp.intro')}</p>
      <label className="mcp-check">
        <input
          type="checkbox"
          checked={status?.enabled ?? false}
          disabled={!status}
          onChange={(e) => run(api.setEnabled(e.target.checked))}
        />
        <span>{t('mcp.enable')}</span>
        {status?.running && <code>{status.url}</code>}
      </label>
      {message && (
        <p className="mcp-error" role="alert">
          {message}
        </p>
      )}

      <div className="mcp-section">{t('mcp.sessions')}</div>
      <div className="mcp-sessions">
        {tree.sessions.length === 0 && <div className="mcp-empty">{t('mcp.noSessions')}</div>}
        {[...tree.sessions].sort(byName).map((s) => (
          <label key={s.id} className="mcp-check">
            <input
              type="checkbox"
              checked={status?.allowed.includes(s.id) ?? false}
              disabled={!status}
              onChange={(e) => run(api.setAllowed(s.id, e.target.checked))}
            />
            <span>{s.name}</span>
            <small>
              {[folderPath(s.folderId), `${s.username}@${s.host}`].filter(Boolean).join(' · ')}
            </small>
          </label>
        ))}
      </div>
      <p className="mcp-hint">{t('mcp.hint')}</p>
      <p className="mcp-warn">{t('mcp.warn')}</p>

      <form
        className="mcp-port"
        onSubmit={(e) => {
          e.preventDefault()
          run(api.setPort(Number(port)))
        }}
      >
        <label>
          {t('mcp.port')}{' '}
          <input value={port} inputMode="numeric" onChange={(e) => setPort(e.target.value)} />
        </label>
        <button type="submit" disabled={!status || port === String(status.port)}>
          {t('mcp.portApply')}
        </button>
      </form>

      <div className="modal-actions mcp-actions">
        <button type="button" onClick={() => run(api.openLog())}>
          {t('mcp.log')}
        </button>
        <button
          type="button"
          disabled={!status?.enabled}
          onClick={() => run(api.resetToken(), t('mcp.tokenReset'))}
        >
          {t('mcp.resetToken')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!status?.enabled}
          onClick={() => run(api.copyConfig(), t('mcp.copied'))}
        >
          {t('mcp.copy')}
        </button>
        <button type="button" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
    </Modal>
  )
}

/** 창이 뜨자마자 실수로 누르지 않도록 실행 버튼을 잠깐 막는 시간 */
const ARM_MS = 700

/**
 * 명령 승인 창. 터미널에 글을 쓰던 중에 떠도 Enter·Esc 로 승인되거나 거부되지 않게,
 * 버튼에 자동 포커스를 주지 않고 바깥 클릭과 Esc 로 닫지 않는다.
 */
export function McpApprovalDialog({
  request,
  waiting,
  onDecide
}: {
  request: McpApproval
  /** 뒤에 더 기다리는 요청 수 */
  waiting: number
  onDecide: (ok: boolean) => void
}): React.JSX.Element {
  const t = useT()
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARM_MS)
    return () => clearTimeout(timer)
  }, [])
  const lines = request.command.split('\n').length
  return (
    <div className="modal-backdrop top">
      <div
        className="modal"
        style={{ width: 600 }}
        role="alertdialog"
        aria-modal="true"
        aria-label={t('mcp.ask.title')}
        tabIndex={-1}
        ref={(el) => {
          if (el && !el.contains(document.activeElement)) el.focus()
        }}
      >
        <div className="modal-title">{t('mcp.ask.title')}</div>
        <p className="modal-message">
          <b>{request.sessionName}</b> <code>{request.target}</code>
        </p>
        <pre className="mcp-command">{request.command}</pre>
        <p className="mcp-warn">
          {lines > 1 && <b>{t('mcp.ask.lines', { n: lines })} </b>}
          {t('mcp.ask.note')}
        </p>
        <div className="modal-actions">
          {waiting > 0 && <span className="mcp-waiting">{t('mcp.ask.more', { n: waiting })}</span>}
          <button type="button" onClick={() => onDecide(false)}>
            {t('mcp.ask.deny')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={!armed}
            onClick={() => onDecide(true)}
          >
            {t('mcp.ask.allow')}
          </button>
        </div>
      </div>
    </div>
  )
}
