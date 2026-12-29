import { assert, test } from 'orca/testing'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { run } from './cli'
import { feedbackAbout, sendFeedback } from './feedback'
import { FEEDBACK_FORMS, feedbackBody, feedbackFormUrl, feedbackProblem, type FeedbackType } from './feedback-forms'

const TYPES: FeedbackType[] = ['bug', 'feature']
const LABELS = { bug: 'bug', feature: 'feature request' }
const file = (path: string) => readFileSync(new globalThis.URL(`../.github/${path}`, import.meta.url), 'utf8')
const BUG = { title: '  Start does nothing ', version: '1.2.3', 'orca-version': '1.4.323', os: 'macOS 27.0.1', steps: '@octocat\n$(id)', expected: 'It starts', actual: 'It does not' }

type Call = Parameters<typeof run>
/** Stands in for the CLIs, so no test reaches GitHub. */
function fakeRun(answer: (...call: Call) => string) {
  const calls: Call[] = []
  return { calls, run: (async (...call: Call) => (calls.push(call), answer(...call))) as typeof run }
}
const failing = (error: object) => fakeRun(() => { throw Object.assign(new Error('failed'), error) }).run
const silent = () => {}

test('the panel asks what the web forms ask, under the same ids and headings', () => {
  for (const type of TYPES) {
    const yml = file(`ISSUE_TEMPLATE/${FEEDBACK_FORMS[type].template}`)
    const asked = [...yml.matchAll(/id: (\S+)\n\s+attributes:\n\s+label: (.+)/g)].map(([, id, heading]) => [id, heading])
    // The logs go with what happened, to keep the panel's form short.
    assert.deepEqual(FEEDBACK_FORMS[type].fields.map(({ id, heading }) => [id, heading]), asked.filter(([id]) => id !== 'logs'))
    assert.match(yml, new RegExp(`^labels: \\["${LABELS[type]}", "needs-triage"\\]$`, 'm'))
  }
})

test('the labelling workflow knows each type by how its text starts', () => {
  const yml = file('workflows/label-feedback.yml')
  const [, bugStart, bugLabel, otherLabel] = /LABEL: \$\{\{ startsWith\(github\.event\.issue\.body, '([^']+)'\) && '([^']+)' \|\| '([^']+)' \}\}/.exec(yml)!
  const starts = [.../ if: (.+)/.exec(yml)![1]!.matchAll(/'([^']+)'/g)].map(([, start]) => start!)
  const labelOf = (body: string) => (starts.some((start) => body.startsWith(start)) ? (body.startsWith(bugStart!) ? bugLabel : otherLabel) : null)
  for (const type of TYPES) {
    // Whatever is typed, even nothing or the other form's heading.
    assert.equal(labelOf(feedbackBody(type, {})), LABELS[type])
    assert.equal(labelOf(feedbackBody(type, { version: '### What are you trying to do?', problem: '### Plugin version' })), LABELS[type])
  }
  assert.equal(labelOf('Something else'), null)
})

test('a form needs a name and its required answers, but no versions', () => {
  assert.equal(feedbackProblem('bug', { ...BUG, title: ' ' }), 'Enter an issue name.')
  assert.equal(feedbackProblem('bug', { ...BUG, steps: '\n' }), 'Fill in "Steps to reproduce".')
  assert.equal(feedbackProblem('bug', { ...BUG, version: '', os: '' }), null)
  assert.equal(feedbackProblem('feature', { title: 'Sort', problem: 'Find one', solution: 'By name' }), null)
})

test('an issue is posted to this repo over stdin, as typed', async () => {
  const { calls, run } = fakeRun(() => JSON.stringify({ number: 64, html_url: 'https://github.com/rr235/orca-task-radar/issues/64' }))
  assert.deepEqual(await sendFeedback(run, silent, { type: 'bug', values: BUG }), { kind: 'created', number: 64, url: 'https://github.com/rr235/orca-task-radar/issues/64' })
  const [tool, args, , input] = calls[0]!
  assert.deepEqual([tool, args], ['gh', ['api', 'repos/rr235/orca-task-radar/issues', '--hostname', 'github.com', '--method', 'POST', '--input', '-']])
  const { title, body } = JSON.parse(input!) as { title: string; body: string }
  assert.equal(title, 'Start does nothing')
  assert.match(body, /^### Plugin version\n\n1\.2\.3\n\n### Orca version\n\n1\.4\.323\n\n[^]*### Steps to reproduce\n\n@octocat\n\$\(id\)$/)
})

test('a post that failed says why, and one GitHub may have taken is not called a failure', async () => {
  const send = (error: object) => sendFeedback(failing(error), silent, { type: 'bug', values: BUG })
  assert.deepEqual(await send({ message: 'gh: Issues are disabled (HTTP 410)' }), { kind: 'failed', message: 'GitHub did not create the issue: Issues are disabled (HTTP 410)' })
  assert.match(JSON.stringify(await send({ message: 'gh: Bad credentials (HTTP 401)' })), /gh auth login/)
  assert.deepEqual(await send({ timedOut: true }), { kind: 'unconfirmed' })
  assert.deepEqual(await send({ message: 'gh: Bad Gateway (HTTP 502)' }), { kind: 'unconfirmed' })
  assert.deepEqual(await send({ message: 'Post "https://api.github.com/repos/rr235/orca-task-radar/issues": EOF' }), { kind: 'unconfirmed' })
  assert.equal((await send({ message: 'error connecting to api.github.com' })).kind, 'failed')
  assert.deepEqual(await sendFeedback(fakeRun(() => '').run, silent, { type: 'bug', values: BUG }), { kind: 'unconfirmed' })
  const long = fakeRun(() => '')
  assert.equal((await sendFeedback(long.run, silent, { type: 'bug', values: { ...BUG, actual: 'x'.repeat(70000) } })).kind, 'failed')
  assert.equal(long.calls.length, 0)
})

test('the account and versions come from the CLIs, and a missing Orca CLI only leaves its version open', async () => {
  const about = await feedbackAbout(fakeRun((tool) => (tool === 'gh' ? 'octocat\n' : 'orca 1.4.323\n')).run, silent)
  assert.deepEqual(about.account, { login: 'octocat' })
  assert.equal(about.values['orca-version'], '1.4.323')
  assert.ok(about.values.version && about.values.os)
  const without = await feedbackAbout(failing({ notFound: true }), silent)
  assert.match(JSON.stringify(without.account), /was not found/)
  assert.equal(without.values['orca-version'], '')
})

test('the link to the web form carries what was typed, or only the short answers when it is long', () => {
  const url = new globalThis.URL(feedbackFormUrl('bug', BUG))
  assert.deepEqual([url.searchParams.get('template'), url.searchParams.get('title'), url.searchParams.get('steps')], ['bug_report.yml', 'Start does nothing', '@octocat\n$(id)'])
  const long = new globalThis.URL(feedbackFormUrl('bug', { ...BUG, actual: 'x'.repeat(9000) }))
  assert.deepEqual([long.searchParams.get('version'), long.searchParams.get('actual')], ['1.2.3', null])
})

test('the gh program itself gets the whole issue on stdin', async () => {
  // The stand-in is a shell script.
  if (process.platform === 'win32') {
    return
  }
  const folder = mkdtempSync(join(tmpdir(), 'feedback-'))
  const path = process.env.PATH
  writeFileSync(join(folder, 'gh'), `#!/bin/sh\ncat > "${folder}/sent"\necho '{"number":7,"html_url":"https://example.com/7"}'\n`, { mode: 0o755 })
  process.env.PATH = `${folder}:${path}`
  try {
    const actual = 'é'.repeat(30000)
    assert.deepEqual(await sendFeedback(run, silent, { type: 'bug', values: { ...BUG, actual } }), { kind: 'created', number: 7, url: 'https://example.com/7' })
    const { body } = JSON.parse(readFileSync(join(folder, 'sent'), 'utf8')) as { body: string }
    assert.ok(body.includes(actual))
  } finally {
    process.env.PATH = path
    rmSync(folder, { recursive: true })
  }
})
