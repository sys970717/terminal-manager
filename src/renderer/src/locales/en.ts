// Copyright (c) 2026 sys970717 — PolyForm Perimeter 1.0.0
import type { ko } from './ko'

/** 화면 영어 문구 */
export const en: { [K in keyof typeof ko]: string } = {
  'lang.switchTitle': 'Language / 언어',

  // 공통
  'common.ok': 'OK',
  'common.cancel': 'Cancel',
  'common.delete': 'Delete',
  'common.close': 'Close',
  'common.save': 'Save',
  'common.saving': 'Saving...',
  'common.irreversible': 'This cannot be undone.',

  // 탭 바 / 빈 화면
  'tab.localTitleMac': 'Terminal',
  'tab.close': 'Close (middle-click)',
  'tab.newLocal': 'New local terminal ({mod}+Shift+T)',
  'tab.menuLabel': 'Tab menu',
  'tab.menu.moveFirst': 'Move to first',
  'tab.menu.detach': 'Open in new window',
  'tab.detach.failed': 'Could not move the tab to a new window. The original tab is kept.',
  'tab.detach.timeout':
    'The new window did not connect within 15 seconds. The original tab is kept.',
  'tabbar.quick': 'Quick Connect',
  'tabbar.quickTitle': 'Quick Connect ({mod}+Shift+K)',
  'empty.hint': 'Double-click a session on the left, or press {mod}+Shift+K to connect.',
  'empty.openLocal': 'Open local {title}',

  // 사이드바
  'sidebar.title': 'Sessions',
  'sidebar.addSession': '+ Session',
  'sidebar.addFolder': '+ Folder',
  'sidebar.newSession': 'New Session',
  'sidebar.newFolder': 'New Folder',
  'sidebar.newSubfolder': 'New Subfolder',
  'sidebar.rename': 'Rename',
  'sidebar.deleteFolder': 'Delete Folder',
  'sidebar.connect': 'Connect',
  'sidebar.edit': 'Edit',
  'sidebar.duplicate': 'Duplicate',
  'sidebar.delete': 'Delete',
  'sidebar.search': 'Search (name, host, folder)',
  'sidebar.sessionTitle': '{target} (double-click to connect)',
  'sidebar.empty': 'No saved sessions.',
  'sidebar.addFirst': '+ Add your first session',
  'session.noMatch': 'No matching sessions',

  // 빠른 접속
  'quick.placeholder': 'Search sessions, Enter to connect (Esc to close)',

  // 세션/폴더 삭제·이름
  'session.deleteTitle': 'Delete Session',
  'session.deleteConfirm':
    'Delete session "{name}"? Its saved password will also be removed. (The key file is not deleted.)',
  'folder.deleteTitle': 'Delete Folder',
  'folder.deleteConfirm':
    'Delete folder "{name}"? Sessions and subfolders inside it are not deleted; they move to the parent folder.',
  'folder.renameTitle': 'Rename Folder',
  'folder.newTitle': 'New Folder',
  'folder.nameLabel': 'Folder name',

  // 세션 편집 대화상자
  'session.newTitle': 'New Session',
  'session.editTitle': 'Edit Session',
  'session.saved.title': 'Session Saved',
  'session.saved.message': 'Session “{name}” was saved, but please review the following.',
  'session.saved.hint':
    'Check that the key path is correct. You can fix it anytime in Edit Session.',
  'session.form.required': 'Required',
  'session.form.name': 'Name',
  'session.form.namePlaceholder': 'A name to recognize this session, e.g. TB-DEV-LINUX-API',
  'session.form.folder': 'Folder',
  'session.form.root': '(Root)',
  'session.form.host': 'Host',
  'session.form.hostPlaceholder': 'IP or domain',
  'session.form.port': 'Port',
  'session.form.username': 'Username',
  'session.form.usernamePlaceholder': 'e.g. ec2-user',
  'session.form.authMethod': 'Authentication method',
  'session.form.auth': 'Auth',
  'session.form.pemKey': 'PEM Key',
  'session.form.password': 'Password',
  'session.form.keyFile': 'Key File (PEM)',
  'session.form.browse': 'Browse',
  'session.form.keyPathOnly': 'Only the file path is saved, not the key contents.',
  'session.form.passphrase': 'Passphrase (if any)',
  'session.form.savedTypeToChange': 'Saved (type to change)',
  'session.form.passphraseEmpty': 'Leave blank if none',
  'session.form.passphraseNoEnc':
    'Encrypted storage is unavailable on this PC, so the passphrase will not be saved.',
  'session.form.clearPassphrase': 'Delete saved passphrase',
  'session.form.passwordEmpty': 'Leave blank to enter it each time you connect',
  'session.form.clearPassword': 'Delete saved password',
  'session.form.encMac': 'Encrypted with the macOS Keychain. Never stored in plain text.',
  'session.form.encWin': 'Encrypted with your Windows account (DPAPI). Never stored in plain text.',
  'session.form.passwordNoEnc':
    'Encrypted storage is unavailable on this PC, so the password will not be saved.',

  // 세션 입력 검증
  'session.valid.name': 'Enter a name, e.g. Production API server',
  'session.valid.hostRequired': 'Enter a host (IP or domain).',
  'session.valid.hostFormat': 'Enter an IP (e.g. 10.0.0.5) or a domain (e.g. dev.example.com).',
  'session.valid.port': 'A number from 1 to 65535',
  'session.valid.username': 'Enter a username, e.g. ec2-user',
  'session.valid.keyPath': 'Select a PEM key file.',

  // 터미널
  'term.processExited': '[Process exited: {code}]',
  'term.reconnecting': '[Reconnecting...]',
  'term.connectFailed': 'Connection failed.',
  'term.disconnected': 'Disconnected.',
  'term.reconnect': 'Reconnect',

  // 업로드 / 다운로드 (드롭 오버레이, 진행 알림)
  'upload.dropHere': 'Drop to upload',
  'upload.dropToDir': 'Uploads to {dir} (the folder open in the file panel)',
  'upload.dropToHome': "Uploads to this account's home folder (~)",
  'upload.tabDisconnected': 'This tab is disconnected',
  'upload.sshOnly': 'Uploading works only in SSH tabs',
  'upload.preparing': 'Preparing...',
  'upload.running': 'Uploading',
  'upload.done': 'Uploaded {n} files → {dir}',
  'upload.done1': 'Uploaded 1 file → {dir}',
  'upload.cancelled': 'Upload cancelled.',
  'upload.failed': 'Upload failed: {msg}',
  'download.running': 'Downloading',
  'download.done': 'Downloaded {n} files → {dir}',
  'download.done1': 'Downloaded 1 file → {dir}',
  'download.cancelled': 'Download cancelled.',
  'download.failed': 'Download failed: {msg}',
  'download.openFolder': 'Open Folder',

  // 원격 파일 패널
  'files.strip': 'Files',
  'files.openPanel': 'Open remote file panel (browse folders, upload to any folder)',
  'files.title': 'Remote Files',
  'files.hidden': 'Show hidden',
  'files.hiddenTitle': 'Show files whose names start with "."',
  'files.closePanel': 'Close file panel',
  'files.up': 'Parent folder (Backspace)',
  'files.home': 'Home folder',
  'files.refresh': 'Refresh',
  'files.addrTitle': 'Click to type a path',
  'files.download': 'Download',
  'files.downloadN': 'Download ({n})',
  'files.downloadTitle': 'Download selected items to this PC',
  'files.newFolder': 'New Folder',
  'files.defaultFolderName': 'New folder',
  'files.rename': 'Rename',
  'files.renameMenu': 'Rename',
  'files.renameTitle': 'Rename (F2)',
  'files.deleteN': 'Delete ({n})',
  'files.deleteTitle': 'Delete (Del)',
  'files.open': 'Open',
  'files.copyPath': 'Copy Path',
  'files.cdHere': 'cd here',
  'files.cdTitle': 'cd to this folder in the terminal',
  'files.col.name': 'Name',
  'files.col.size': 'Size',
  'files.col.mtime': 'Modified',
  'files.col.perm': 'Permissions',
  'files.offline': 'Files will appear once connected.',
  'files.loading': 'Loading...',
  'files.noListing': 'Nothing to show.',
  'files.emptyDir': 'This folder is empty. Drag files here to upload.',
  'files.linkTitle': '{name} (link)',
  'files.uploadTo': '⤓ Upload to {target}',
  'files.items': '{n} items',
  'files.items1': '1 item',
  'files.selectedOf': '{n} selected / {total}',
  'files.hint':
    'Drag files in to upload (onto a folder row to upload there) · Right-click for more',
  'files.busy.mkdir': 'Creating folder...',
  'files.busy.rename': 'Renaming...',
  'files.busy.delete': 'Deleting... ({n})',
  'files.delete.one': "Delete '{name}' from the server?",
  'files.delete.many': 'Delete {n} items from the server?',
  'files.delete.more': '... and {n} more',
  'files.delete.dirWarn': 'Folders are deleted along with everything inside them.',

  // Session export / import
  'sidebar.moreTitle': 'Export / import',
  'sidebar.export': 'Export sessions…',
  'sidebar.import': 'Import sessions…',
  'sidebar.importSshConfig': 'Import ~/.ssh/config…',
  'transfer.exportEmpty': 'There are no sessions to export.',
  'transfer.exported': 'Exported {n} sessions (without passwords): {path}',
  'transfer.imported':
    'Imported {n} sessions into the "{folder}" folder. You will enter passwords when you connect.',
  'transfer.importedNone': 'No sessions to import.',
  'transfer.skipped': 'Skipped {n} entries that were not valid.',
  'transfer.skippedProxy':
    'Skipped {n} hosts that use a jump host (ProxyJump), which is not supported yet.',

  // Font size
  'font.size': 'Font size {size}',

  // Search in terminal
  'search.placeholder': 'Find in terminal',
  'search.none': 'No results',
  'search.many': '{n}+ results',
  'search.prev': 'Previous (Shift+Enter)',
  'search.next': 'Next (Enter)',
  'search.close': 'Close (Esc)',

  // MCP connection
  'tabbar.mcpOn': 'MCP connection settings (on)',
  'tabbar.mcpOff': 'MCP connection settings (off)',
  'mcp.title': 'MCP connection',
  'mcp.intro':
    'Lets other programs on this PC (MCP clients) run commands on the sessions you allow. This app does the login and never hands over passwords or keys. You approve every command before it runs.',
  'mcp.enable': 'Turn on MCP connection',
  'mcp.sessions': 'Allowed sessions',
  'mcp.noSessions': 'No saved sessions.',
  'mcp.hint':
    'Changes here apply right away, with no new token needed. Copy the client config again only after you change the port or create a new token.',
  'mcp.warn':
    'Command output goes to the connected client, which may send it to an outside service. Do not allow servers that show personal data or secrets.',
  'mcp.port': 'Port',
  'mcp.portApply': 'Change',
  'mcp.log': 'Command log',
  'mcp.resetToken': 'New token',
  'mcp.tokenReset': 'Created a new token. Copy the client config again and update your client.',
  'mcp.copy': 'Copy client config',
  'mcp.copied': 'Copied the client config. It contains a token, so do not share it.',
  'mcp.ask.title': 'Run this command?',
  'mcp.ask.note': 'An MCP client asked for this. The output goes to that client.',
  'mcp.ask.lines': 'This command has {n} lines. Check all of it.',
  'mcp.ask.more': '{n} more waiting',
  'mcp.ask.deny': 'Deny',
  'mcp.ask.allow': 'Run once'
}
