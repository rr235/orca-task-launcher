// What `lsof` and `ps` print about the processes behind a workflow's port and terminal. Pure, so the tests feed
// it their output.

/** The process ids `lsof -t` prints, one per line. */
export function listenerPids(output: string): number[] {
  return [...new Set(output.split('\n').map((line) => Number(line.trim())).filter((pid) => Number.isInteger(pid) && pid > 1))]
}

/** Each process's working folder, from `lsof -a -d cwd -Fpn -p <pids>`: a `p<pid>` line, then `n<path>`. */
export function processFolders(output: string): Map<number, string> {
  const folders = new Map<number, string>()
  let pid: number | null = null
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) {
      pid = Number(line.slice(1))
    } else if (line.startsWith('n') && pid !== null && Number.isInteger(pid)) {
      folders.set(pid, line.slice(1))
    }
  }
  return folders
}

/** Whether the processes listening on a port are the workflow's: each runs in its folder or below. */
export function listenersInFolder(pids: readonly number[], folders: ReadonlyMap<number, string>, path: string): boolean {
  const root = path.replace(/\/+$/, '')
  return pids.length > 0 && pids.every((pid) => {
    const folder = folders.get(pid)
    return folder !== undefined && (folder === root || folder.startsWith(`${root}/`))
  })
}

/** A process's parent and whether it lacks a controlling terminal, from `ps -o ppid=,tty= -p <pid>`.
 *  A daemon has none (`??` on macOS, `?` on Linux). */
export type ProcessParent = { ppid: number | null; detached: boolean }

export function processParent(output: string): ProcessParent {
  const [, ppidText, tty] = /^\s*(\d+)\s+(\S+)/.exec(output) ?? []
  const ppid = Number(ppidText)
  return { ppid: Number.isInteger(ppid) && ppid > 1 ? ppid : null, detached: !tty || /^\?+$/.test(tty) }
}

/** The Orca terminal a process was started in: Orca puts `ORCA_PANE_KEY` and `ORCA_TERMINAL_HANDLE` in a terminal's environment. */
export type OrcaVariables = { paneKey: string | null; handle: string | null }

/**
 * Each process's two Orca variables, by pid, from `ps eww -o pid=,command= -p <pids>`. macOS can only
 * hand over a process's whole environment, so each line is cut down to these two as it is read.
 */
export function orcaVariables(output: string): Map<number, OrcaVariables> {
  const found = new Map<number, OrcaVariables>()
  for (const line of output.split('\n')) {
    const pid = Number(/^\s*(\d+)\s/.exec(line)?.[1])
    if (pid) {
      found.set(pid, {
        paneKey: /\sORCA_PANE_KEY=(\S+)/.exec(line)?.[1] ?? null,
        handle: /\sORCA_TERMINAL_HANDLE=(term_\S+)/.exec(line)?.[1] ?? null
      })
    }
  }
  return found
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'tcsh', 'csh', 'nu', 'login'])

/**
 * The foreground processes (`+`) in a terminal, other than shells, from `ps -ax -o pid=,tty=,stat=,comm=`:
 * the commands that may run in an Orca terminal. Prompt helpers run in the background.
 */
export function foregroundCommands(psOutput: string): number[] {
  return psOutput.split('\n').flatMap((line) => {
    const [, pid, tty, stat, program] = /^\s*(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line) ?? []
    const name = program?.trim().split('/').pop()?.replace(/^-/, '') ?? ''
    return pid && stat.includes('+') && !/^\?+$/.test(tty) && name && !SHELLS.has(name) ? [Number(pid)] : []
  })
}

/**
 * Whether one of these foreground commands runs in the terminal, by its Orca variables. macOS hides
 * the environment of its own binaries, so a command such as `/bin/sleep` is not seen; dev servers
 * (node, bun, deno) are.
 */
export function commandRunning(variables: ReadonlyMap<number, OrcaVariables>, paneKey: string | null, handle: string): boolean {
  return [...variables.values()].some((v) => (paneKey !== null && v.paneKey === paneKey) || v.handle === handle)
}
