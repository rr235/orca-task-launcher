// Posts a bug report or feature request as an issue of this plugin's own repo, signed in as the person using `gh`.
// Its labels are not sent: GitHub drops them from anyone without push access, so
// .github/workflows/label-feedback.yml adds them once the issue is open.
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import process from 'node:process'
import type { run as runTool } from './cli'
import { FEEDBACK_REPO, feedbackBody, type FeedbackType, type FeedbackValues } from './feedback-forms'
import { ghFailure, ghProblem } from './issues'
import { readPluginVersion } from './manifest'
import type { FeedbackAbout, FeedbackAnswer } from './protocol'

type Run = typeof runTool
type Log = (message: string) => void

const SEND_TIMEOUT_MS = 30000
// GitHub's own limit on an issue's text.
const MAX_BODY = 65536

/** The system's name and version as people know them: Node only gives the kernel's on macOS and Linux. */
async function systemName(): Promise<string> {
  const read = (file: string, pattern: RegExp) => readFile(file, 'utf8').then((text: string) => pattern.exec(text)?.[1] ?? null, () => null)
  if (process.platform === 'darwin') {
    const version = await read('/System/Library/CoreServices/SystemVersion.plist', /<key>ProductVersion<\/key>\s*<string>([^<]+)/)
    return version ? `macOS ${version}` : 'macOS'
  }
  if (process.platform === 'linux') {
    return (await read('/etc/os-release', /^PRETTY_NAME="?([^"\n]+)/m)) ?? `Linux ${os.release()}`
  }
  return os.version()
}

/** Who the issue would be posted as, and the versions sent with a report. One that cannot be read is left empty. */
export async function feedbackAbout(run: Run, log: Log): Promise<FeedbackAbout> {
  const [account, version, orca, system] = await Promise.all([
    run('gh', ['api', 'user', '--hostname', 'github.com', '--jq', '.login']).then(
      (login) => ({ login: login.trim() }),
      (error: Error) => {
        log(`feedback.about: gh failed: ${error.message}`)
        return { problem: ghProblem(error) ?? 'GitHub did not answer. Check your connection, then try again.' }
      }
    ),
    readPluginVersion(log),
    // On Windows `orca` can be the app itself, which gives no version and would hold up sending.
    process.platform === 'win32' ? '' : run('orca', ['--version']).then((text) => /\d+\.\d+\.\d+\S*/.exec(text)?.[0] ?? '', () => ''),
    systemName()
  ])
  return { account, values: { version: version ?? '', 'orca-version': orca, os: system } }
}

export async function sendFeedback(run: Run, log: Log, { type, values }: { type: FeedbackType; values: FeedbackValues }): Promise<FeedbackAnswer> {
  const body = feedbackBody(type, values)
  if (body.length > MAX_BODY) {
    return { kind: 'failed', message: 'This is too long for a GitHub issue. Shorten it, then try again.' }
  }
  let answer: string
  try {
    // Over stdin, so what was typed is never read as an argument, whatever its length or first character.
    const input = JSON.stringify({ title: values.title?.trim(), body })
    answer = await run('gh', ['api', `repos/${FEEDBACK_REPO}/issues`, '--hostname', 'github.com', '--method', 'POST', '--input', '-'], SEND_TIMEOUT_MS, input)
  } catch (error) {
    const { message } = error as Error
    log(`feedback.send: gh failed: ${message}`)
    // Only when GitHub refused it or was never reached is there surely no issue. After a timeout, a lost connection or
    // a fault of GitHub's own there can be one, so that is no reason to send it again.
    if (ghProblem(error as Error) || /HTTP 4\d\d|^error connecting to/.test(message)) {
      return { kind: 'failed', message: ghFailure(error as Error, 'GitHub did not create the issue') }
    }
    return { kind: 'unconfirmed' }
  }
  try {
    const { number, html_url: url } = JSON.parse(answer) as { number?: unknown; html_url?: unknown }
    if (typeof number === 'number' && typeof url === 'string') {
      return { kind: 'created', number, url }
    }
  } catch {
    // Not the issue: said below.
  }
  log('feedback.send: gh gave no issue back')
  return { kind: 'unconfirmed' }
}
