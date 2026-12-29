// Runs the `orca` and `gh` CLIs, `lsof` and `ps` as the same user. The worker starts under the Orca app, without the
// login shell's PATH, so each tool is tried at its usual install locations too.
import { execFile } from 'node:child_process'
import process from 'node:process'

// On Linux, `orca` is usually the GNOME screen reader, so Orca's CLI is `orca-ide` there.
const ORCA_CLI = process.env.ORCA_CLI_COMMAND
  ? [process.env.ORCA_CLI_COMMAND]
  : process.platform === 'linux'
    ? ['orca-ide']
    : ['orca', '/Applications/Orca.app/Contents/Resources/bin/orca']

const CANDIDATES = {
  orca: ORCA_CLI,
  gh: ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh'],
  // lsof and ps find the terminal a workflow's server runs in.
  lsof: ['lsof', '/usr/sbin/lsof', '/usr/bin/lsof'],
  ps: ['ps', '/bin/ps', '/usr/bin/ps']
} as const

const DEFAULT_TIMEOUT_MS = 15000
// The worker has no locale either, and without one lsof writes `Café` as `Caf\xc3\xa9`.
const LSOF_ENV = { ...process.env, LC_CTYPE: process.platform === 'darwin' ? 'UTF-8' : 'C.UTF-8' }

export type Tool = keyof typeof CANDIDATES

function exec(file: string, args: string[], timeout: number, env = process.env, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { env, timeout, maxBuffer: 32 * 1024 * 1024 }, (error: Error | null, stdout: string, stderr: string) => {
      if (error) {
        const notFound = (error as { code?: string }).code === 'ENOENT'
        reject(Object.assign(new Error(stderr.trim() || error.message), { notFound, timedOut: Boolean((error as { killed?: boolean }).killed) }))
        return
      }
      resolve(stdout)
    })
    if (input !== undefined) {
      // A tool that is missing or ends early closes this first; the callback above says why.
      child.stdin?.on('error', () => {})
      child.stdin?.end(input)
    }
  })
}

/** stdout of `tool args`, given `input` on its stdin, from the first install location that exists. */
export async function run(tool: Tool, args: string[], timeout = DEFAULT_TIMEOUT_MS, input?: string): Promise<string> {
  let lastError: unknown = new Error(`${tool} was not found`)
  for (const file of CANDIDATES[tool]) {
    try {
      return await exec(file, args, timeout, tool === 'lsof' ? LSOF_ENV : undefined, input)
    } catch (error) {
      lastError = error
      if (!(error as { notFound?: boolean }).notFound) {
        throw error
      }
    }
  }
  throw lastError
}
