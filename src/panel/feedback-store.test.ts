import { assert, test } from 'orca/testing'
import type { FeedbackAnswer } from '../protocol'
import { held, openStore, settle, type Panel } from './testing'
import { popoverView } from './view'

const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const shown = (panel: Panel) => popoverView(panel.store.state)
const sent = (panel: Panel) => panel.calls.filter(([name]) => name === 'feedback.send').map(([, input]) => input)

async function openForm(answers: Parameters<typeof openStore>[0] = {}, kept?: Map<string, unknown>): Promise<Panel> {
  const panel = openStore(answers, kept)
  panel.store.set({ popover: 'bug' })
  await panel.store.feedback.load()
  await settle()
  return panel
}
function fill({ store }: Panel): void {
  for (const [field, value] of Object.entries({ title: 'Broken <b>', steps: 'Press', expected: 'Works', actual: 'Does not' })) {
    store.feedback.edit('bug', field, value)
  }
}

test('a report asks only for its answers, is sent with the versions, and gives way to its link', async () => {
  const panel = await openForm()
  const { store } = panel
  assert.match(words(shown(panel)), /^Report a bug Files a bug report with the maintainer\. Issue Name \* Actual behaviour \* Expected behaviour \* Steps to reproduce \* Send Cancel$/)
  assert.equal(await store.feedback.send('bug'), false)
  assert.match(shown(panel), /role="alert">Enter an issue name\./)
  fill(panel)
  assert.match(shown(panel), /value="Broken &lt;b&gt;"/)
  assert.equal(await store.feedback.send('bug'), true)
  assert.deepEqual(sent(panel), [{ type: 'bug', values: { title: 'Broken <b>', version: '1.2.3', 'orca-version': '1.4.323', os: 'macOS 27.0.1', steps: 'Press', expected: 'Works', actual: 'Does not' } }])
  assert.match(words(shown(panel)), /Issue #64 created github\.com\/rr235\/orca-task-radar\/issues\/64 Recommended: add screenshots of the problem\./)
  store.set({ popover: null })
  store.set({ popover: 'bug' })
  assert.deepEqual([store.feedback.state.created, store.feedback.state.drafts.bug], [{}, {}])
  panel.stop()
})

test('only the answers that are needed have an asterisk', async () => {
  const panel = await openForm()
  panel.store.set({ popover: 'feature' })
  assert.match(words(shown(panel)), /Issue Name \* What are you trying to do\? \* Proposed solution \* Alternatives considered Send/)
  panel.stop()
})

test('one press posts once, and a failure keeps what was typed', async () => {
  const answer = held<FeedbackAnswer>()
  const panel = await openForm({ 'feedback.send': () => answer.promise })
  const { feedback } = panel.store
  fill(panel)
  const first = feedback.send('bug')
  assert.match(shown(panel), /readonly[^]*disabled>Sending</)
  assert.equal(await feedback.send('bug'), false)
  answer.resolve({ kind: 'failed', message: 'Issues are disabled' })
  assert.equal(await first, false)
  assert.equal(sent(panel).length, 1)
  assert.match(shown(panel), /Issues are disabled/)
  assert.equal(feedback.state.drafts.bug.title, 'Broken <b>')
  panel.stop()
})

test('an issue nobody confirmed points to GitHub, also when the panel closed meanwhile', async () => {
  const kept = new Map<string, unknown>()
  const panel = await openForm({ 'feedback.send': () => new Promise(() => {}) }, kept)
  fill(panel)
  void panel.store.feedback.send('bug')
  panel.stop()
  const again = openStore({}, kept)
  await settle()
  assert.equal(again.store.state.popover, 'bug', 'the form comes back with the panel')
  assert.match(words(shown(again)), /Could not confirm that the issue was created\. .*Check GitHub$/)
  again.store.feedback.edit('bug', 'steps', 'Press twice')
  again.stop()
  const later = openStore({}, kept)
  assert.match(words(shown(later)), /Press twice.*Could not confirm/, 'also after an edit')
  later.stop()
  const failed = await openForm({ 'feedback.send': () => Promise.reject(new Error('timeout')) })
  fill(failed)
  await failed.store.feedback.send('bug')
  assert.match(words(shown(failed)), /Could not confirm/)
  failed.stop()
})

test('without a GitHub account the panel says what to do, and a retry brings the form back', async () => {
  const panel = await openForm({ 'feedback.about': () => ({ account: { problem: 'gh is not signed in.' }, values: { version: '1.2.3' } }) })
  fill(panel)
  assert.match(words(shown(panel)), /Cannot post from here gh is not signed in\. .*Try again Open form on GitHub$/)
  assert.match(shown(panel), /issues\/new\?template=bug_report\.yml&amp;title=Broken/)
  assert.equal(await panel.store.feedback.send('bug'), false)
  panel.answers['feedback.about'] = () => ({ account: { login: 'octocat' }, values: {} })
  await panel.store.feedback.load()
  assert.match(words(shown(panel)), /Steps to reproduce \* Press Send/)
  panel.stop()
})

test('a created issue does not bring its form back, and Cancel forgets what was typed', async () => {
  const kept = new Map<string, unknown>()
  const panel = await openForm({}, kept)
  fill(panel)
  await panel.store.feedback.send('bug')
  panel.stop()
  assert.equal(openedPopover(kept), null)
  panel.store.feedback.edit('feature', 'title', 'Sort')
  panel.store.feedback.discard('feature')
  assert.deepEqual(panel.store.feedback.state.drafts.feature, {})
})
function openedPopover(kept: Map<string, unknown>) {
  const { store, stop } = openStore({}, kept)
  stop()
  return store.state.popover
}
