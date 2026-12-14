// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
import {
  app,
  ipcMain,
  safeStorage,
  dialog,
  BrowserWindow,
  type OpenDialogOptions,
  type OpenDialogReturnValue,
  type SaveDialogOptions,
  type SaveDialogReturnValue
} from 'electron'
import { join } from 'path'
import { promises as fsp } from 'fs'
import { homedir, userInfo } from 'os'
import type { ExportResult, ImportResult, SaveSessionResult, SessionInput } from '../shared/types'
import { createStore, type Store } from './storeCore.ts'
import {
  buildExport,
  MAX_IMPORT_BYTES,
  parseImportFile,
  parseSshConfig
} from './sessionTransfer.ts'
import { checkKeyFile } from './keyCheck.ts'
import { t } from './i18n.ts'

/**
 * 세션/폴더 저장소 (Electron 연결부). 실제 로직은 storeCore.ts.
 * - 파일: %APPDATA%/terminal-manager/sessions.json  (git 저장소 밖)
 * - 비밀번호/passphrase 는 safeStorage(Windows DPAPI)로 암호화한 base64 만 저장. 평문 저장 안 함.
 * - PEM 키는 "경로"만 저장하고 키 내용은 저장하지 않음.
 */

export type { ConnectInfo } from './storeCore.ts'

let store: Store | null = null

function getStore(): Store {
  store ??= createStore({
    filePath: join(app.getPath('userData'), 'sessions.json'),
    crypto: safeStorage,
    onCorrupt: ({ filePath, backupPath, reason }) => {
      void dialog.showMessageBox({
        type: 'warning',
        title: t('store.corrupt.title'),
        message: t('store.corrupt.message'),
        detail: backupPath
          ? t('store.corrupt.detailBackedUp', { path: backupPath, reason })
          : t('store.corrupt.detailNoBackup', { path: filePath, reason })
      })
    }
  })
  return store
}

export const getTree = (): ReturnType<Store['getTree']> => getStore().getTree()
export const getConnectInfo = (id: string): ReturnType<Store['getConnectInfo']> =>
  getStore().getConnectInfo(id)

// ───── 내보내기 / 가져오기 (파일 선택은 main 이 OS 대화상자로 받는다. 렌더러는 경로를 넘기지 않는다) ─────

/** 오늘 날짜 (YYYY-MM-DD, 내 PC 시간대) */
function today(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const showSave = (
  win: BrowserWindow | null,
  o: SaveDialogOptions
): Promise<SaveDialogReturnValue> =>
  win ? dialog.showSaveDialog(win, o) : dialog.showSaveDialog(o)
const showOpen = (
  win: BrowserWindow | null,
  o: OpenDialogOptions
): Promise<OpenDialogReturnValue> =>
  win ? dialog.showOpenDialog(win, o) : dialog.showOpenDialog(o)

/** 고른 파일을 읽는다. 너무 크면 잘못된 파일로 본다 */
async function readPicked(path: string): Promise<string> {
  const st = await fsp.stat(path)
  if (st.size > MAX_IMPORT_BYTES) throw new Error(t('import.tooLarge'))
  return fsp.readFile(path, 'utf8')
}

async function exportSessions(win: BrowserWindow | null): Promise<ExportResult | undefined> {
  const tree = getTree()
  const r = await showSave(win, {
    title: t('export.dialogTitle'),
    defaultPath: join(app.getPath('documents'), `terminal-manager-sessions-${today()}.json`),
    filters: [{ name: 'JSON', extensions: ['json'] }]
  })
  if (r.canceled || !r.filePath) return undefined
  const file = buildExport(tree, new Date())
  await fsp.writeFile(r.filePath, JSON.stringify(file, null, 2), 'utf8')
  return { sessions: file.sessions.length, folders: file.folders.length, path: r.filePath }
}

async function importSessions(win: BrowserWindow | null): Promise<ImportResult | undefined> {
  const r = await showOpen(win, {
    title: t('import.dialogTitle'),
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  })
  if (r.canceled || !r.filePaths[0]) return undefined
  const { tree, skipped } = parseImportFile(await readPicked(r.filePaths[0]))
  if (tree.sessions.length === 0 && tree.folders.length === 0)
    return { sessions: 0, folders: 0, skipped, skippedProxy: 0 }
  const folder = t('import.folderName', { date: today() })
  const n = await getStore().importTree(tree, folder)
  return { ...n, skipped, skippedProxy: 0, folder }
}

async function importSshConfig(win: BrowserWindow | null): Promise<ImportResult | undefined> {
  const home = homedir()
  const r = await showOpen(win, {
    title: t('import.sshConfigTitle'),
    defaultPath: join(home, '.ssh', 'config'),
    properties: ['openFile', 'showHiddenFiles']
  })
  if (r.canceled || !r.filePaths[0]) return undefined
  const res = parseSshConfig(await readPicked(r.filePaths[0]), {
    home,
    defaultUser: userInfo().username
  })
  const base = { skipped: res.skippedInvalid, skippedProxy: res.skippedProxy }
  if (res.tree.sessions.length === 0) return { sessions: 0, folders: 0, ...base }
  const folder = t('import.sshConfigFolder', { date: today() })
  const n = await getStore().importTree(res.tree, folder)
  return { ...n, ...base, folder }
}

export function registerSessionHandlers(): void {
  ipcMain.handle('sessions:tree', () => getTree())
  ipcMain.handle(
    'sessions:saveSession',
    async (_e, input: SessionInput): Promise<SaveSessionResult> => {
      const info = await getStore().saveSession(input)
      // 저장이 끝난 뒤에 확인. 경고가 있어도 저장은 성공이며, 확인 실패/지연은 저장을 막지 않는다.
      if (info.authType !== 'key') return info
      const warnings = await checkKeyFile(info.keyPath).catch(() => [])
      return warnings.length > 0 ? { ...info, warnings } : info
    }
  )
  ipcMain.handle('sessions:deleteSession', (_e, id: string) => getStore().deleteSession(id))
  ipcMain.handle('sessions:duplicateSession', (_e, id: string) => getStore().duplicateSession(id))
  ipcMain.handle('sessions:saveFolder', (_e, f) => getStore().saveFolder(f))
  ipcMain.handle('sessions:deleteFolder', (_e, id: string) => getStore().deleteFolder(id))
  ipcMain.handle('sessions:move', (_e, kind, id, target) => getStore().move(kind, id, target))
  ipcMain.handle('sessions:export', (e) => exportSessions(BrowserWindow.fromWebContents(e.sender)))
  ipcMain.handle('sessions:import', (e) => importSessions(BrowserWindow.fromWebContents(e.sender)))
  ipcMain.handle('sessions:importSshConfig', (e) =>
    importSshConfig(BrowserWindow.fromWebContents(e.sender))
  )
  ipcMain.handle('dialog:pickKeyFile', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, {
      title: t('dialog.keyFile.title'),
      properties: ['openFile', 'showHiddenFiles'],
      filters: [
        { name: t('dialog.keyFile.filterKeys'), extensions: ['pem', 'key', 'ppk', ''] },
        { name: t('dialog.keyFile.filterAll'), extensions: ['*'] }
      ]
    })
    return r.canceled ? undefined : r.filePaths[0]
  })
}
