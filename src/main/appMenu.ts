// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'

/**
 * 앱 메뉴와 창 단축키.
 *
 * Electron 기본 메뉴에는 새로고침(Ctrl/Cmd+R, F5)과 화면 확대/축소(Ctrl/Cmd + = / - / 0)가 들어 있다.
 * 새로고침되면 열린 터미널이 모두 끊기고, 확대/축소 키는 터미널 글꼴 크기 단축키와 겹친다.
 * 그래서 Windows/Linux 는 메뉴를 없애고, macOS 는 복사·붙여넣기와 종료에 필요한 메뉴만 둔다.
 *
 * before-input-event 에서 키를 막으면 화면(터미널)도 그 키를 받지 못한다.
 * (예: 셸의 Ctrl+R 기록 검색, Ctrl+Alt+R 다시 연결) 그래서 개발 모드의 F12 말고는 막지 않는다.
 */
export function installAppMenu(): void {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
    return
  }
  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/** 개발 모드에서만: F12 로 개발자 도구를 열고 닫는다 */
export function watchDevShortcuts(win: BrowserWindow): void {
  const wc = win.webContents
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || input.code !== 'F12') return
    e.preventDefault()
    if (wc.isDevToolsOpened()) wc.closeDevTools()
    else wc.openDevTools({ mode: 'undocked' })
  })
}
