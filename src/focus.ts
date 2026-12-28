// Brings an agent session's terminal to the front with Orca's `terminal.focus`. The plugin API lists a
// workspace's terminals without their tabs and panes, so Orca's CLI `terminal list` finds the terminal by
// the tab and pane in the session's pane key; both name it by the same id. A chat is not a terminal, and Orca
// has no way yet to focus a chat tab, so a chat's workspace shows without it.
import type { OrcaWorkerApi } from 'orca/worker'
import { run } from './cli'
import { terminalHandleFor } from './issues'

// Orca lists at most this many terminals per workspace here; a session's terminal past it is not focused.
const TERMINAL_LIMIT = '200'
/** How the id of a folder workspace, one without a Git worktree, starts; the id is its CLI selector too. */
export const FOLDER = 'folder:'

/** Shows the terminal that runs the session in `paneKey`, in the worktree `worktreeId`. */
export async function focusTerminal(host: OrcaWorkerApi['host'], worktreeId: string, paneKey: string): Promise<void> {
  if (!host.has('terminal.focus')) {
    throw new Error('This Orca cannot focus a terminal.')
  }
  const listJson = await run('orca', ['terminal', 'list', '--worktree', worktreeId.startsWith(FOLDER) ? worktreeId : `id:${worktreeId}`, '--limit', TERMINAL_LIMIT, '--json'])
  const terminalId = terminalHandleFor(listJson, paneKey)
  if (!terminalId) {
    throw new Error('Orca lists no open terminal for this session; a chat has none.')
  }
  const { focused } = await host.call('terminal.focus', { terminalId })
  if (!focused) {
    throw new Error('Orca did not move to the terminal.')
  }
}
