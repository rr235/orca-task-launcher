// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, stored, test, type MockHost, type MockRequests, type TestPanel } from 'orca/testing'
import { NO_BOARDS, sessionsFor } from './issues'
import type { JsonValue } from 'orca'
import type { BoardFields, Issue, IssueList, ProjectRef, Session } from './protocol'
import * as panel from './panel'

// A section header, by its exact title.
const section = (title: string) => ({ type: 'Text', text: title }) as const
// A section's arrow, which opens and closes it, by the section's title.
const arrow = (title: string) => ({ type: 'IconButton', label: new RegExp(`^(Open|Close) ${title}$`) }) as const

const PROJECT = { id: 'github:acme/web', repo: 'acme/web', name: 'Web' }
const API = { id: 'github:acme/api', repo: 'acme/api', name: 'API' }
const ISSUE: Issue = {
  number: 159,
  title: 'Show the saved theme on reload',
  url: 'https://github.com/acme/web/issues/159',
  labels: ['ui'],
  assignees: ['octocat'],
  author: 'octocat',
  milestone: 'v1.0',
  type: 'Task'
}
const BACKLOG: Issue = {
  ...ISSUE,
  number: 62,
  title: 'Write the install guide',
  labels: [],
  assignees: [],
  author: 'hubot',
  milestone: null,
  type: 'Feature'
}
const READY: IssueList = { kind: 'ready', project: PROJECT, issues: [ISSUE, BACKLOG], sessions: {}, viewer: 'octocat' }
const BOARDS: BoardFields = {
  fields: ['Status', 'Size', 'Priority'],
  states: ['Backlog', 'Ready', 'Done'],
  values: { 159: { Status: 'Ready', Size: 'M', Priority: 'High' }, 62: { Status: 'Backlog', Priority: 'Low' } }
}
const SESSION: Session = {
  worktreeId: 'repo::/w/issue-159',
  name: 'issue-159-show-the-saved-theme',
  branch: 'issue-159-show-the-saved-theme',
  agents: [{ key: 'tab1:leaf1', title: 'Saved theme fix', agent: 'claude', chat: false, working: true }]
}
const STARTED: IssueList = { ...READY, sessions: { 159: SESSION } }
/** The answer to `project.active`. */
const at = (project: ProjectRef | null, sessions: Record<number, Session> = {}) => ({ project, sessions, open: [], bots: [] })
const SAVED_READY = { status: '=Ready', assignee: '*any', label: '*any', author: '*any', milestone: '*any', type: '*any' }
const CAPABILITIES = ['storage:own', 'workspace:read']
const VERSION = '1.2.3-beta+4'
const BUG_FORM = 'https://github.com/rr235/orca-task-launcher/issues/new?template=bug_report.yml'
/** Presses Report a bug and returns the URL the panel asked Orca to open. */
async function reportUrl(view: TestPanel, h: MockHost): Promise<unknown> {
  await view.press({ label: 'Report a bug' })
  return (h.callsOf('shell.openExternal').at(-1) as { url?: string } | undefined)?.url
}

/** A worker that answers with READY and BOARDS, unless a request is overridden. */
const worker = (requests: MockRequests = {}, storage?: Record<string, JsonValue>) =>
  mockHost({
    capabilities: CAPABILITIES,
    storage,
    requests: {
      'project.active': () => at(PROJECT),
      'projects.list': () => [API, PROJECT],
      'issues.load': () => READY,
      'boardFields.load': () => BOARDS,
      'plugin.version': () => VERSION,
      ...requests
    }
  })

const host = (list: IssueList, started: IssueList = STARTED, boards: BoardFields = BOARDS) => {
  const calls: unknown[] = []
  let current = list
  return {
    calls,
    host: worker({
      'project.active': () => (current.kind === 'ready' ? at(current.project, current.sessions) : at(null)),
      'issues.load': () => current,
      'boardFields.load': () => boards,
      'issue.start': (input: unknown) => {
        calls.push(input)
        current = started
        return null
      },
      'session.focus': (input: unknown) => {
        calls.push(input)
        return null
      }
    })
  }
}

/** Opens the panel as Orca does: Orca first delivers the current context to each new
 *  `workspace.changed` subscriber, which the test host leaves to the test. */
async function open(options: Parameters<typeof mount>[1]): Promise<TestPanel> {
  const view = await mount(panel, options)
  await view.emit('workspace.changed', { context: null })
  return view
}

/** A promise the test settles, to hold a worker request open. */
function held<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Waits until the panel shows what `check` looks for, while a request is still held open. */
async function until(view: TestPanel, check: () => unknown): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.ok(check(), JSON.stringify(view.summary()))
}

test('Start flushes a template edit before asking the worker to launch', async () => {
  let saved: unknown
  const h = worker({ 'issue.start': () => { saved = h.data().storage.templates; return null } })
  const view = await open({ host: h })
  await view.type({ label: 'Web prompt template' }, 'Review {{issue_url}}', { replace: true })
  await view.press({ label: 'Start #159' })
  assert.deepEqual(saved, {
    default: 'Complete {{issue_url}}',
    projects: [{ repo: 'acme/web', name: 'Web', template: 'Review {{issue_url}}' }]
  })
  await view.unmount()
})

test('opening the panel loads the issues and board fields once', async () => {
  const counts = { active: 0, issues: 0, boards: 0 }
  const h = worker({
    'project.active': () => (counts.active++, at(PROJECT)),
    'issues.load': () => (counts.issues++, READY),
    'boardFields.load': () => (counts.boards++, BOARDS)
  })
  const view = await open({ host: h })
  assert.ok(view.find({ label: 'Start #159' }))
  assert.deepEqual(counts, { active: 1, issues: 1, boards: 1 })
  await view.unmount()
})

test('a GitHub label that matches a control sentinel remains filterable', async () => {
  const sentinelList: IssueList = { ...READY, issues: [{ ...ISSUE, labels: ['*any'] }, BACKLOG] }
  const view = await open({ host: worker({ 'issues.load': () => sentinelList }) })
  await view.press(arrow('Filter'))
  await view.select({ label: 'Label' }, '=*any')
  assert.ok(view.find({ label: 'Start #159' }))
  assert.equal(view.find({ label: 'Start #62' }), null)
  await view.unmount()
})

test('a project switch that sends no workspace event still shows the new project', async () => {
  const OTHER = { id: 'github:acme/api', repo: 'acme/api', name: 'API' }
  const otherList: IssueList = { ...READY, project: OTHER, issues: [{ ...BACKLOG, number: 7, url: 'https://github.com/acme/api/issues/7' }] }
  let active = PROJECT
  const h = worker({
    'project.active': () => at(active),
    'issues.load': (input: { projectId: string }) => (input.projectId === OTHER.id ? otherList : READY)
  })
  const view = await open({ host: h })
  assert.ok(view.find({ label: 'Start #159' }))
  await panel.checkActiveProject()
  await view.settled()
  assert.ok(view.find({ label: 'Start #159' }))
  active = OTHER
  await panel.checkActiveProject()
  await view.settled()
  assert.equal(view.find({ label: 'Start #159' }), null)
  assert.ok(view.find({ label: 'Start #7' }))
  await view.unmount()
})

test('a project check that finishes after closing does not start a new load', async () => {
  const pending = held<typeof PROJECT | null>()
  let calls = 0
  const view = await open({ host: worker({
    'project.active': () => (++calls === 1 ? at(PROJECT) : pending.promise.then(at))
  }) })
  const checking = panel.checkActiveProject()
  await until(view, () => calls === 2)
  await view.unmount()
  pending.resolve(null)
  await checking
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(calls, 2)
})

test('a failed project lookup hides the previous project issues', async () => {
  let offline = false
  const h = worker({ 'project.active': () => { if (offline) { throw new Error('offline') }; return at(PROJECT) } })
  const view = await open({ host: h })
  assert.ok(view.find({ label: 'Start #159' }))
  offline = true
  await view.emit('workspace.changed', { context: null })
  assert.equal(view.find({ label: 'Start #159' }), null)
  assert.ok(view.find({ text: 'Could not load the issues.' }))
  await view.unmount()
})

test('a load error shows its own message', async () => {
  const message = 'gh is not signed in. Run gh auth login in a terminal, then try again.'
  const view = await open({ host: worker({ 'issues.load': () => ({ kind: 'error', message }) }) })
  assert.ok(view.find({ text: message }))
  await view.unmount()
})

test('without boards, every issue shows, with no Status filter, even one saved earlier', async () => {
  const view = await open({ host: host(READY, STARTED, NO_BOARDS).host, persisted: { plugin: { filters: stored({ [PROJECT.id]: SAVED_READY }, 3) } } })
  assert.ok(view.find({ label: 'Start #159' }))
  assert.ok(view.find({ label: 'Start #62' }))
  await view.press(arrow('Filter'))
  assert.equal(view.find({ label: 'Status' }), null)
  assert.ok(view.find({ label: 'Label' }))
  await view.unmount()
})

test('an answer with no boards replaces cached board filters, and returning fields reuse the saved Status', async () => {
  let boards: BoardFields = NO_BOARDS
  const view = await open({
    host: worker({ 'boardFields.load': () => boards }),
    persisted: { plugin: { issueLists: { [PROJECT.id]: { list: READY, boards: BOARDS } }, filters: stored({ [PROJECT.id]: SAVED_READY }, 3) } }
  })
  assert.ok(view.find({ label: 'Start #159' }))
  assert.ok(view.find({ label: 'Start #62' }))
  assert.ok(view.find(section('Filter')))
  assert.equal(view.find({ text: 'M' }), null)
  boards = BOARDS
  await view.emit('workspace.changed', { context: null })
  assert.ok(view.find({ label: 'Start #159' }))
  assert.equal(view.find({ label: 'Start #62' }), null)
  assert.ok(view.find(section('Filter (1)')))
  await view.unmount()
})

test('issues render before the board fields answer, which then fill in', async () => {
  let list: IssueList = READY
  let boards: () => BoardFields | Promise<BoardFields> = () => NO_BOARDS
  const view = await open({ host: worker({ 'issues.load': () => list, 'boardFields.load': () => boards() }) })
  assert.equal(view.find({ text: 'M' }), null)
  const pending = held<BoardFields>()
  list = { ...READY, issues: [{ ...ISSUE, number: 7, title: 'A new issue' }, ...READY.issues] }
  boards = () => pending.promise
  const refreshed = view.emit('workspace.changed', { context: null })
  await until(view, () => view.find({ label: 'Start #7' }))
  assert.equal(view.find({ text: 'M' }), null)
  pending.resolve(BOARDS)
  await refreshed
  assert.ok(view.find({ text: 'M' }))
  await view.unmount()
})

test('a failed board query leaves the list and its fields intact', async () => {
  let failing = false
  const h = worker({ 'boardFields.load': () => { if (failing) { throw new Error('read:project scope required') }; return BOARDS } })
  const view = await open({ host: h })
  assert.ok(view.find({ text: 'M' }))
  failing = true
  await view.emit('workspace.changed', { context: null })
  assert.ok(view.find({ label: 'Start #159' }))
  assert.ok(view.find({ label: 'Start #62' }))
  assert.ok(view.find({ text: 'M' }))
  assert.equal(view.find({ text: 'Could not load the issues.' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a delayed board answer from the previous repo cannot filter the current repo issues', async () => {
  const previous = held<BoardFields>()
  let project = PROJECT
  let first = true
  const view = await mount(panel, {
    host: worker({
      'project.active': () => at(project),
      'issues.load': () => ({ ...READY, project }),
      'boardFields.load': () => {
        if (first) {
          first = false
          return previous.promise
        }
        throw new Error('No board access for the new repo')
      }
    }),
    persisted: { plugin: { filters: stored({ [PROJECT.id]: SAVED_READY }, 3) } }
  })
  const loading = view.emit('workspace.changed', { context: null })
  await until(view, () => view.find({ label: 'Start #159' }))
  project = { ...PROJECT, repo: 'acme/new-web', name: 'New web' }
  const refreshed = view.emit('workspace.changed', { context: null })
  await until(view, () => view.find({ label: 'New web prompt template' }))
  previous.resolve(BOARDS)
  await Promise.all([loading, refreshed])
  assert.ok(view.find({ label: 'Start #159' }))
  assert.ok(view.find({ label: 'Start #62' }))
  assert.equal(view.find({ text: 'M' }), null)
  assert.ok(view.find(section('Filter')))
  await view.unmount()
})

test('board fields still arrive while another refresh of the same project is pending', async () => {
  const first = held<BoardFields>()
  const second = held<BoardFields>()
  let requests = 0
  const view = await mount(panel, {
    host: worker({ 'boardFields.load': () => (++requests === 1 ? first.promise : second.promise) })
  })
  const loading = view.emit('workspace.changed', { context: null })
  await until(view, () => view.find({ label: 'Start #159' }))
  const refreshed = view.emit('workspace.changed', { context: null })
  await until(view, () => requests === 2)
  first.resolve(BOARDS)
  const filling = view.settled()
  await until(view, () => view.find({ text: 'M' }))
  second.resolve(NO_BOARDS)
  await Promise.all([loading, refreshed, filling])
  assert.equal(view.find({ text: 'M' }), null)
  await view.unmount()
})

test('a structured refresh error preserves the selected project cache', async () => {
  const message = 'GitHub could not load the issues: unavailable'
  const view = await open({
    host: worker({ 'issues.load': () => ({ kind: 'error', message }) }),
    persisted: { plugin: { issueLists: { [PROJECT.id]: { list: READY, boards: BOARDS } } } }
  })
  assert.ok(view.find({ label: 'Start #159' }))
  assert.ok(view.find({ text: 'M' }))
  assert.ok(view.find({ text: message }))
  await view.unmount()
})

test('Start still works after loading without project boards', async () => {
  const { host: h, calls } = host(READY, STARTED, NO_BOARDS)
  const view = await open({ host: h })
  await view.press({ label: 'Start #159' })
  assert.deepEqual(calls, [{ projectId: PROJECT.id, repo: PROJECT.repo, issue: ISSUE }])
  assert.ok(view.find({ text: 'issue-159-show-the-saved-theme' }))
  assert.equal(view.find({ label: 'Start #159' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('Start sends the issue to the worker and shows its session, worktree and branch', async () => {
  const { host: h, calls } = host(READY)
  const view = await open({ host: h })
  assert.equal(view.valueOf({ label: 'Web prompt template' }), 'Complete {{issue_url}}')
  assert.ok(view.find({ text: 'ui' }))

  await view.press({ label: 'Start #159' })
  assert.deepEqual(calls, [{ projectId: PROJECT.id, repo: PROJECT.repo, issue: ISSUE }])
  assert.ok(view.find({ type: 'Text', text: 'Saved theme fix' }))
  // The branch has the worktree's name, so one line shows both.
  assert.equal(view.findAll({ type: 'Text', text: 'issue-159-show-the-saved-theme' }).length, 1)
  assert.equal(view.find({ label: 'Start #159' }), null)

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('working subagents open from the activity icon and keep issue activity when an ancestor stops working', async () => {
  const review = { paneKey: 'tab2:leaf2', parentPaneKey: 'tab1:leaf1', conversationName: 'swe-review 159', agentType: 'codex', state: 'working' }
  const child = { paneKey: 'tab3:leaf3', parentPaneKey: review.paneKey, conversationName: 'Check theme contrast', state: 'working' }
  const agents = [{ paneKey: 'tab1:leaf1', conversationName: 'Saved theme fix', state: 'done' }, review, child]
  const list = JSON.stringify({ result: { worktrees: [{
    id: SESSION.worktreeId, projectId: PROJECT.id, linkedIssue: 159,
    displayName: SESSION.name, branch: SESSION.branch, path: '/w/issue-159'
  }] } })
  const readSessions = () => sessionsFor(PROJECT.id, list, JSON.stringify({ result: { worktrees: [{ worktreeId: SESSION.worktreeId, agents }] } }))
  let sessions = readSessions()
  const opened: unknown[] = []
  const view = await open({
    host: worker({
      'project.active': () => at(PROJECT, sessions),
      'issues.load': () => ({ ...READY, sessions }),
      'session.focus': (input: unknown) => (opened.push(input), null)
    })
  })
  const activity = () => view.find({ label: 'Agent working on #159' })
  assert.ok(view.find({ type: 'Text', text: 'swe-review 159' }))
  assert.ok(view.find({ type: 'Text', text: child.conversationName }))
  assert.ok(activity())
  // The activity icon opens the session at work, not the idle one that started it.
  await view.press({ label: 'Agent working on #159' })
  assert.deepEqual(opened, [{ worktreeId: SESSION.worktreeId, key: 'tab2:leaf2' }])

  // A waiting review drops off with its subtree, but its working child keeps the issue active.
  review.state = 'waiting'
  sessions = readSessions()
  await panel.checkActiveProject()
  await view.settled()
  assert.equal(view.find({ type: 'Text', text: review.conversationName }), null)
  assert.equal(view.find({ type: 'Text', text: child.conversationName }), null)
  const stillActive = activity()
  await view.press({ label: 'Agent working on #159' })
  assert.deepEqual(opened.at(-1), { worktreeId: SESSION.worktreeId, key: child.paneKey })

  // Once every agent stops working, the activity icon goes.
  child.state = 'done'
  sessions = readSessions()
  await panel.checkActiveProject()
  await view.settled()
  const gone = view.find({ type: 'Text', text: 'swe-review 159' })
  const idleActivity = activity()
  await view.unmount()
  assert.ok(stillActive)
  assert.equal(gone, null)
  assert.equal(idleActivity, null)
})

test('a renamed session shows its new name without a workspace event', async () => {
  let sessions: Record<number, Session> = { 159: SESSION }
  const view = await open({
    host: worker({ 'project.active': () => at(PROJECT, sessions), 'issues.load': () => ({ ...READY, sessions }) })
  })
  assert.ok(view.find({ type: 'Text', text: 'Saved theme fix' }))
  sessions = { 159: { ...SESSION, agents: [{ ...SESSION.agents[0]!, title: 'Theme persistence fix' }] } }
  await panel.checkActiveProject()
  await view.settled()
  const renamed = view.find({ type: 'Text', text: 'Theme persistence fix' })
  await view.unmount()
  assert.ok(renamed)
})

test('editing the template saves it for the focused project only', async () => {
  const { host: h } = host(READY)
  const view = await open({ host: h })
  await view.type({ label: 'Web prompt template' }, 'Work on #{{issue_number}}', { replace: true })
  await new Promise((resolve) => setTimeout(resolve, 800))
  assert.deepEqual(h.data().storage.templates, {
    default: 'Complete {{issue_url}}',
    projects: [{ repo: 'acme/web', name: 'Web', template: 'Work on #{{issue_number}}' }]
  })
  await view.unmount()
})

test('without a GitHub repository focused, says so', async () => {
  const view = await open({ host: host({ kind: 'no-project' }).host })
  assert.ok(view.find({ label: 'No GitHub repository' }))
  await view.unmount()
})

test('a Start that times out but still created the worktree shows it, not an error', async () => {
  let current: IssueList = READY
  const h = worker({
    'issues.load': () => current,
    'issue.start': () => {
      current = STARTED
      throw new Error('timeout')
    }
  })
  const view = await open({ host: h })
  await view.press({ label: 'Start #159' })
  assert.ok(view.find({ text: 'issue-159-show-the-saved-theme' }))
  assert.equal(view.find({ text: 'Could not confirm this start. Check Orca worktrees before retrying.' }), null)
  await view.unmount()
})

test('a section shows its description and content only while open', async () => {
  const view = await open({ host: host(READY).host })
  const description = { type: 'Text', text: 'Fields to be shown inside the issue list below. Squares indicate the background colour for the issue label.' } as const
  const checkbox = { type: 'Checkbox', testId: 'display:Labels' } as const
  assert.equal(view.find(description), null)
  await view.press({ type: 'IconButton', label: 'Open Display fields' })
  assert.ok(view.find(description))
  assert.ok(view.find(checkbox))
  await view.press({ type: 'IconButton', label: 'Close Display fields' })
  assert.equal(view.find(description), null)
  assert.equal(view.find(checkbox), null)
  await view.unmount()
})

test('display fields choose the labels and board fields each card shows', async () => {
  const view = await open({ host: host(READY).host })
  assert.ok(view.find({ text: 'M' }))
  assert.equal(view.find({ text: 'High' }), null)
  await view.press(arrow('Display fields'))
  await view.toggle({ testId: 'display:field:Priority' })
  await view.toggle({ testId: 'display:field:Size' })
  await view.toggle({ testId: 'display:Labels' })
  assert.ok(view.find({ text: 'High' }))
  assert.equal(view.find({ text: 'M' }), null)
  assert.equal(view.find({ text: 'ui' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('label and board field colours stay independent and survive reopening', async () => {
  const board = { ...BOARDS, fields: [...BOARDS.fields, 'Labels'], values: { 159: { ...BOARDS.values[159], Labels: 'Board value' } } }
  const h = host(READY, STARTED, board).host
  let view = await open({ host: h, persisted: { plugin: { display: { labels: true, fields: ['Size', 'Labels'] } } } })
  const tone = (text: string) => view.findAll({ type: 'Box', text }).find((e) => e.props.background)?.props.background
  const initialLabelTone = tone('ui')
  await view.press(arrow('Display fields'))
  await view.press({ testId: 'color:field:Labels:danger' })
  assert.equal(tone('ui'), initialLabelTone)
  await view.press({ testId: 'color:Labels:warning' })
  assert.equal(tone('ui'), 'warning')
  assert.equal(tone('Board value'), 'danger')
  const persisted = { plugin: view.persisted.plugin }
  await view.unmount()
  view = await open({ host: h, persisted })
  assert.equal(tone('ui'), 'warning')
  assert.equal(tone('Board value'), 'danger')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('filters narrow the list, count in the title, and Clear all resets them', async () => {
  const view = await open({ host: host(READY).host })
  await view.press(arrow('Filter'))
  await view.select({ label: 'Assignee' }, '*me')
  assert.equal(view.find({ label: 'Start #62' }), null)
  assert.ok(view.find({ label: 'Start #159' }))
  await view.select({ label: 'Issue type' }, '=Feature')
  assert.ok(view.find({ text: 'No issues match the filters.' }))
  assert.ok(view.find(section('Filter (2)')))
  await view.press({ text: 'Clear all' })
  assert.ok(view.find({ label: 'Start #62' }))
  assert.ok(view.find(section('Filter')))
  await view.select({ label: 'Milestone' }, '*none')
  assert.equal(view.find({ label: 'Start #159' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

// A repo with more open issues than one GitHub page: the oldest is #1, assigned to the viewer,
// and every issue has its own author, so the Author filter has more values than a Select draws.
const MANY = 600
const manyIssues: Issue[] = Array.from({ length: MANY }, (_, i) => ({
  ...BACKLOG,
  number: MANY - i,
  title: `Issue number ${MANY - i} with a fairly typical title length`,
  url: `https://github.com/acme/web/issues/${MANY - i}`,
  labels: ['bug', 'ui'],
  assignees: MANY - i === 1 ? ['octocat'] : [],
  author: `user${i}`
}))
const MANY_READY: IssueList = { ...READY, issues: manyIssues }
const MANY_BOARDS: BoardFields = {
  ...BOARDS,
  values: Object.fromEntries(manyIssues.map((i) => [i.number, { Status: 'Backlog', Size: 'M' }]))
}

test('a long list draws one page of cards at a time, and the filters reach its oldest issue', async () => {
  const view = await open({ host: host(MANY_READY, MANY_READY, MANY_BOARDS).host })
  await view.press(arrow('Filter'))
  // Each card carries its two labels and the Size pill shown by default.
  assert.equal(view.findAll({ text: 'M' }).length, panel.CARDS_PER_PAGE)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.equal(view.findAll({ type: 'IconButton', label: /^Start #/ }).length, panel.CARDS_PER_PAGE)
  assert.ok(view.find({ label: 'Start #600' }))
  assert.ok(view.find({ text: `Issues 1–100 of ${MANY}` }))
  await view.press({ text: '→' })
  assert.ok(view.find({ label: 'Start #500' }))
  assert.equal(view.find({ label: 'Start #600' }), null)
  assert.ok(view.find({ text: `Issues 101–200 of ${MANY}` }))
  // Narrowing starts over at the first page, and finds the oldest issue, far past the first 100.
  await view.select({ label: 'Assignee' }, '*me')
  assert.ok(view.find({ label: 'Start #1' }))
  assert.equal(view.findAll({ type: 'IconButton', label: /^Start #/ }).length, 1)
  assert.equal(view.find({ text: '→' }), null)
  await view.press({ text: 'Clear all' })
  assert.ok(view.find({ label: 'Start #600' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('the search matches every word in the number, title and labels, on top of the filters', async () => {
  let project: ProjectRef = PROJECT
  const list = (): IssueList => ({ ...MANY_READY, project }) as IssueList
  const view = await open({ host: worker({ 'project.active': () => at(project), 'issues.load': list }) })
  const type = (text: string) => view.type({ label: 'Search issues' }, text, { replace: true })
  const starts = () => view.findAll({ type: 'IconButton', label: /^Start #/ }).map((e) => e.props.label)
  await view.press(arrow('Display fields'))
  await view.toggle({ testId: 'display:Labels' })
  // #250 is past the first page of cards, and a search from a later page shows its matches from the first.
  await view.press({ text: '→' })
  await type('#250 NUMBER  bug')
  assert.deepEqual(starts(), ['Start #250'])
  await type('#250 absent')
  assert.ok(view.find({ text: 'No issues match the search.' }))
  await type('')
  assert.equal(starts().length, panel.CARDS_PER_PAGE)
  // #1 is the viewer's only issue.
  await view.press(arrow('Filter'))
  await view.select({ label: 'Assignee' }, '*me')
  await type('#250')
  assert.ok(view.find({ text: 'No issues match the search and filters.' }))
  await view.press({ text: 'Clear all' })
  project = { id: 'github:acme/api', repo: 'acme/api', name: 'Api' }
  await view.emit('workspace.changed', { context: null })
  assert.equal(view.valueOf({ label: 'Search issues' }), '')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('board fields cut short say that the oldest issues miss them', async () => {
  const view = await open({ host: host(READY, STARTED, { ...BOARDS, truncated: true }).host })
  assert.ok(view.find({ text: /Board fields did not load for the oldest issues/ }))
  await view.unmount()
  const whole = await open({ host: host(READY).host })
  assert.equal(whole.find({ text: /Board fields did not load/ }), null)
  await whole.unmount()
})

test('the cache keeps only the first issues of a long list, and a cut-short list says so', async () => {
  const view = await open({ host: host({ ...MANY_READY, truncated: true }, MANY_READY, MANY_BOARDS).host })
  const cached = (view.persisted.plugin.issueLists as Record<string, { list: { issues: Issue[] }; boards: BoardFields }>)['github:acme/web']!
  assert.equal(cached.list.issues.length, panel.CACHED_ISSUES)
  assert.equal(Object.keys(cached.boards.values).length, panel.CACHED_ISSUES)
  assert.ok(view.find({ text: /older ones are left out/ }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a filter that matches none of the cached first issues does not say that no issue does', async () => {
  const first = await open({ host: host(MANY_READY, MANY_READY, MANY_BOARDS).host })
  const persisted = { plugin: first.persisted.plugin }
  await first.unmount()
  const loaded = held<IssueList>()
  const filterMe = { status: '*any', assignee: '*me', label: '*any', author: '*any', milestone: '*any', type: '*any' }
  const h = worker({ 'issues.load': () => loaded.promise, 'boardFields.load': () => MANY_BOARDS })
  const view = await mount(panel, { host: h, persisted: { plugin: { ...persisted.plugin, filters: stored({ [PROJECT.id]: filterMe }, 3) } } })
  const refreshed = view.emit('workspace.changed', { context: null })
  // #1, assigned to the viewer, is past the cached first 100.
  await until(view, () => view.find({ text: 'None of these issues match the filters.' }))
  assert.equal(view.find({ text: 'No issues match the filters.' }), null)
  loaded.resolve(MANY_READY)
  await refreshed
  await until(view, () => view.find({ label: 'Start #1' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a filter with more values than a Select draws keeps the chosen one', () => {
  const values = Array.from({ length: 700 }, (_, i) => `user${String(i).padStart(3, '0')}`)
  const all = panel.options([{ value: '*any', label: 'Anyone' }], values, '*any')
  assert.equal(all.length, panel.MAX_OPTIONS)
  const kept = panel.options([{ value: '*any', label: 'Anyone' }], values, '=user699')
  assert.equal(kept.length, panel.MAX_OPTIONS)
  assert.deepEqual(kept.at(-1), { value: '=user699', label: 'user699' })
})

test('reopening shows the cached list and stored template before the project answers', async () => {
  const first = await open({ host: host(READY).host })
  const persisted = { plugin: first.persisted.plugin }
  await first.unmount()
  const active = held<typeof PROJECT>()
  const saved = { default: 'Complete {{issue_url}}', projects: [{ repo: 'acme/web', name: 'Web', template: 'Review {{issue_url}}' }] }
  const h = worker({ 'project.active': () => active.promise.then(at) }, { templates: saved })
  const view = await mount(panel, { host: h, persisted })
  assert.ok(view.find({ label: 'Start #159' }))
  assert.equal(view.valueOf({ label: 'Web prompt template' }), 'Review {{issue_url}}')
  assert.ok(view.find({ text: 'M' }))
  assert.equal(view.find({ label: 'Loading issues' }), null)
  const loading = view.emit('workspace.changed', { context: null })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(view.find({ label: 'Start #159' }))
  assert.equal(view.find({ label: 'Loading issues' }), null)
  active.resolve(PROJECT)
  await loading
  assert.ok(view.find({ label: 'Start #159' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('reopening on another project swaps to that project cached list', async () => {
  const docs = { id: 'github:acme/docs', repo: 'acme/docs', name: 'Docs' }
  const DOCS: IssueList = { ...READY, project: docs, issues: [{ ...BACKLOG, number: 3, title: 'Docs issue', url: 'u3' }] }
  const issues = held<IssueList>()
  const view = await mount(panel, {
    host: worker({ 'project.active': () => at(docs), 'issues.load': () => issues.promise, 'boardFields.load': () => NO_BOARDS }),
    persisted: {
      plugin: {
        lastProjectId: PROJECT.id,
        issueLists: { [PROJECT.id]: { list: READY, boards: BOARDS }, [docs.id]: { list: DOCS, boards: NO_BOARDS } }
      }
    }
  })
  assert.ok(view.find({ label: 'Start #159' }))
  const loading = view.emit('workspace.changed', { context: null })
  await until(view, () => view.find({ label: 'Start #3' }))
  assert.equal(view.find({ label: 'Start #159' }), null)
  assert.equal(view.find({ text: 'M' }), null)
  issues.resolve(DOCS)
  await loading
  assert.ok(view.find({ label: 'Start #3' }))
  await view.unmount()
})

test('reopening shows the selected project cached list at once, never another project list, and a failed refresh says so', async () => {
  const first = await open({ host: host(READY).host })
  const persisted = { plugin: first.persisted.plugin }
  await first.unmount()
  const offline = (project: typeof PROJECT) =>
    worker({
      'project.active': () => at(project),
      'issues.load': () => {
        throw new Error('offline')
      },
      'boardFields.load': () => {
        throw new Error('offline')
      }
    })
  const same = await open({ host: offline(PROJECT), persisted })
  assert.ok(same.find({ label: 'Start #159' }))
  assert.ok(same.find({ text: 'M' }))
  assert.ok(same.find({ text: 'Could not load the issues.' }))
  await same.unmount()
  const other = { id: 'github:acme/docs', repo: 'acme/docs', name: 'Docs' }
  const switched = await open({ host: offline(other), persisted })
  assert.equal(switched.find({ label: 'Start #159' }), null)
  await switched.unmount()
})

test('a list cached under the older boards key is not shown', async () => {
  const h = worker({
    'issues.load': () => {
      throw new Error('offline')
    }
  })
  const view = await open({ host: h, persisted: { plugin: { boards: stored({ [PROJECT.id]: READY }, 2) } } })
  assert.equal(view.find({ label: 'Start #159' }), null)
  assert.ok(view.find({ text: 'Could not load the issues.' }))
  await view.unmount()
})

test('a list cached before sessions had agents and a branch still draws its worktree', async () => {
  const old = { ...READY, sessions: { 159: { worktreeId: 'repo::/w/issue-159', name: 'issue-159-show-the-saved-theme', agent: 'claude' } } }
  const pending = held<IssueList>()
  const view = await mount(panel, {
    host: worker({ 'issues.load': () => pending.promise }),
    persisted: { plugin: { lastProjectId: PROJECT.id, issueLists: { [PROJECT.id]: { list: old, boards: BOARDS } } } }
  })
  const drawn = view.find({ text: 'issue-159-show-the-saved-theme' })
  const errors = [...view.errors]
  pending.resolve(READY)
  await view.unmount()
  assert.ok(drawn)
  assert.deepEqual(errors, [])
})


test('Report a bug opens the bug form with the plugin version filled in', async () => {
  const h = worker()
  const view = await open({ host: h })
  const button = view.find({ label: 'Report a bug' })
  assert.equal(button?.type, 'IconButton')
  assert.equal(button?.props.variant, 'ghost')
  assert.equal(button?.props.icon, 'bug')
  assert.equal(button?.props.tooltip, 'Report a bug. Opens an external link to file a bug.')
  assert.equal(await reportUrl(view, h), `${BUG_FORM}&version=1.2.3-beta%2B4`)
  await view.unmount()
})

test('Report a bug still opens the bug form when the version is unknown', async () => {
  const h = worker({ 'plugin.version': () => { throw new Error('no worker') } })
  const view = await open({ host: h })
  assert.equal(await reportUrl(view, h), BUG_FORM)
  assert.deepEqual([...view.errors], [])
  await view.unmount()
})

test('Report a bug shows while loading, without a project and after a failed load', async () => {
  // Before Orca delivers the first workspace context, no load has started.
  const loading = await mount(panel, { host: worker() })
  assert.ok(loading.find({ type: 'Spinner' }))
  assert.ok(loading.find({ label: 'Report a bug' }))
  await loading.unmount()
  for (const h of [host({ kind: 'no-project' }).host, worker({ 'project.active': () => { throw new Error('offline') } })]) {
    const view = await open({ host: h })
    assert.ok(view.find({ label: 'Report a bug' }), JSON.stringify(view.summary()))
    await view.unmount()
  }
})

test('Request a feature opens the feature request form', async () => {
  const h = worker()
  const view = await open({ host: h })
  const button = view.find({ label: 'Request a feature' })
  assert.equal(button?.props.icon, 'rocket')
  assert.equal(button?.props.variant, 'ghost')
  assert.equal(button?.props.tooltip, 'Request a feature. Opens an external link to request a feature.')
  await view.press({ label: 'Request a feature' })
  assert.equal(
    (h.callsOf('shell.openExternal').at(-1) as { url?: string } | undefined)?.url,
    'https://github.com/rr235/orca-task-launcher/issues/new?template=feature_request.yml'
  )
  await view.unmount()
})

const API_LIST: IssueList = { ...READY, project: API, issues: [{ ...BACKLOG, number: 7, url: 'https://github.com/acme/api/issues/7' }] }
const API_SESSION: Session = { ...SESSION, worktreeId: 'repo::/w/issue-7', name: 'issue-7-api', branch: 'issue-7-api' }

/** A worker with Web and API projects, Web focused; `project.active` answers the sessions of the asked-for project. */
function twoProjects() {
  const state = { active: PROJECT as ProjectRef | null, apiSessions: {} as Record<number, Session>, starts: [] as unknown[], sessionsAsked: [] as unknown[] }
  const list = (id: string): IssueList => (id === API.id ? { ...API_LIST, sessions: state.apiSessions } : READY)
  const h = worker({
    'project.active': (input: { projectId?: string }) => {
      state.sessionsAsked.push(input?.projectId)
      const id = input?.projectId ?? state.active?.id
      return at(state.active, id ? (list(id) as ReadyList).sessions : {})
    },
    'issues.load': (input: { projectId: string }) => list(input.projectId),
    'issue.start': (input: unknown) => {
      state.starts.push(input)
      state.apiSessions = { 7: API_SESSION }
      return null
    }
  })
  return { h, state }
}
type ReadyList = Extract<IssueList, { kind: 'ready' }>

test('the project dropdown lists the projects on the shown one, and picking one shows its issues', async () => {
  const { h } = twoProjects()
  const view = await open({ host: h })
  await view.settled()
  const select = view.find({ type: 'Select', label: 'Project' })
  assert.equal(select?.props.value, PROJECT.id)
  assert.deepEqual(select?.props.options, [{ value: API.id, label: 'API' }, { value: PROJECT.id, label: 'Web' }])
  await view.select({ label: 'Project' }, API.id)
  assert.ok(view.find({ label: 'Start #7' }))
  assert.equal(view.find({ label: 'Start #159' }), null)
  assert.ok(view.find({ label: 'API prompt template' }))
  assert.equal(view.find({ type: 'Select', label: 'Project' })?.props.value, API.id)
  await view.unmount()
})

test('a picked project stays through checks and workspace events until the focused project changes', async () => {
  const { h, state } = twoProjects()
  const view = await open({ host: h })
  await view.select({ label: 'Project' }, API.id)
  await panel.checkActiveProject()
  await view.emit('workspace.changed', { context: null })
  await view.settled()
  assert.ok(view.find({ label: 'Start #7' }))
  // The session check asks for the picked project's sessions.
  state.apiSessions = { 7: API_SESSION }
  await panel.checkActiveProject()
  await view.settled()
  assert.equal(state.sessionsAsked.at(-1), API.id)
  assert.ok(view.find({ text: 'issue-7-api' }))
  state.active = null
  await panel.checkActiveProject()
  await view.settled()
  assert.ok(view.find({ label: 'No GitHub repository' }))
  await view.unmount()
})

test('Start on a picked project starts it there and the list stays on that project', async () => {
  const { h, state } = twoProjects()
  const view = await open({ host: h })
  await view.select({ label: 'Project' }, API.id)
  await view.press({ label: 'Start #7' })
  assert.deepEqual(state.starts, [{ projectId: API.id, repo: API.repo, issue: API_LIST.kind === 'ready' ? API_LIST.issues[0] : null }])
  assert.ok(view.find({ text: 'issue-7-api' }))
  assert.equal(view.find({ label: 'Start #159' }), null)
  await view.unmount()
})

test('without a focused GitHub project, a project can be picked from the dropdown', async () => {
  const { h, state } = twoProjects()
  state.active = null
  const view = await open({ host: h })
  await view.settled()
  assert.ok(view.find({ label: 'No GitHub repository' }))
  assert.equal(view.find({ type: 'Select', label: 'Project' })?.props.value, undefined)
  await view.select({ label: 'Project' }, API.id)
  assert.ok(view.find({ label: 'Start #7' }))
  await view.unmount()
})

test('a pick survives reopening while the focused project stays, and gives way once it changes', async () => {
  const { h, state } = twoProjects()
  const first = await open({ host: h })
  await first.select({ label: 'Project' }, API.id)
  const persisted = { plugin: first.persisted.plugin }
  await first.unmount()
  const same = await open({ host: h, persisted })
  await same.settled()
  assert.ok(same.find({ label: 'Start #7' }))
  const kept = { plugin: same.persisted.plugin }
  await same.unmount()
  state.active = { ...PROJECT, id: 'github:acme/docs', repo: 'acme/docs', name: 'Docs' }
  const moved = await open({ host: worker({ 'project.active': () => at(state.active), 'issues.load': () => ({ ...READY, project: state.active! }) }), persisted: kept })
  await moved.settled()
  assert.equal(moved.find({ label: 'Start #7' }), null)
  assert.ok(moved.find({ label: 'Docs prompt template' }))
  await moved.unmount()
})

test('each project keeps its own filters, and switching projects never carries one over', async () => {
  const { h } = twoProjects()
  const view = await open({ host: h })
  await view.press(arrow('Filter'))
  await view.select({ label: 'Label' }, '=ui')
  assert.equal(view.find({ label: 'Start #62' }), null)
  await view.select({ label: 'Project' }, API.id)
  assert.ok(view.find({ label: 'Start #7' }))
  assert.ok(view.find(section('Filter')))
  await view.select({ label: 'Project' }, PROJECT.id)
  assert.ok(view.find(section('Filter (1)')))
  assert.equal(view.find({ label: 'Start #62' }), null)
  await view.unmount()
})

test('filters saved for every project at once are dropped', async () => {
  const view = await open({ host: worker(), persisted: { plugin: { filters: stored(SAVED_READY, 2) } } })
  assert.ok(view.find({ label: 'Start #62' }))
  assert.ok(view.find(section('Filter')))
  await view.unmount()
})

test('the project picker stays visible before projects load and when the lookup fails', async () => {
  const view = await mount(panel.default, { host: worker() })
  try {
    assert.ok(view.find({ label: 'Loading issues' }))
    assert.ok(view.find({ type: 'Select', label: 'Project' }))
  } finally {
    await view.unmount()
  }
  const failed = await open({ host: worker({
    'projects.list': () => { throw new Error('offline') },
    'project.active': () => { throw new Error('offline') }
  }) })
  try {
    assert.ok(failed.find({ text: 'Could not load the issues.' }))
    assert.ok(failed.find({ type: 'Select', label: 'Project' }))
  } finally {
    await failed.unmount()
  }
})

test('a project picked before the workspace lookup survives reopening', async () => {
  const active = held<ReturnType<typeof at>>()
  const { h } = twoProjects()
  const first = await mount(panel, { host: worker({
    'project.active': () => active.promise,
    'issues.load': () => API_LIST
  }) })
  const loading = first.emit('workspace.changed', { context: null })
  const selected = first.select({ label: 'Project' }, API.id)
  try {
    await until(first, () => first.find({ label: 'Start #7' }))
  } finally {
    active.resolve(at(PROJECT))
    await Promise.all([loading, selected])
    await first.unmount()
  }
  assert.deepEqual(first.errors, [])
  const persisted = { plugin: first.persisted.plugin }
  const reopened = await open({ host: h, persisted })
  try {
    assert.ok(reopened.find({ label: 'Start #7' }))
  } finally {
    await reopened.unmount()
  }
})
