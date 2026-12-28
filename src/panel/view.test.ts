import { assert, test } from 'orca/testing'
import { bodyView, footView, headView, labelTone, popoverView } from './view'
import { projectLogo } from './project-view'
import { ISSUES_PER_PAGE, LABELS_FIELD, startKey, type Section, type SessionsTab, type State } from './store'
import { API, BOARD, issue, ISSUES, openSession, openStore, ready, SESSION, settle, WEB } from './testing'

/** The words a view shows, without its tags. */
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const rows = (html: string) => [...html.matchAll(/data-n="(\d+)"/g)].map(([, n]) => Number(n))

const SECTIONS: Section[] = ['favourites', 'all', 'sessions', 'workflows']
const panel = (state: State) => headView(state) + bodyView(state) + footView(state)
/** What the section, or the tab of the sessions section, shows when it is the only one open. */
const contentOf = (state: State, name: Section | SessionsTab) => {
  const [section, sessionsTab] = name === 'bots' ? (['sessions', 'bots'] as const) : ([name, 'sessions'] as const)
  const view = { ...state, saved: { ...state.saved, openSections: [section], sessionsTab } }
  return /<div class="section-body">([^]*?)<\/div><\/div><\/section>/.exec(panel(view))?.[1] ?? ''
}
/** The project and the titles of the sections, all closed. */
const titles = (state: State) => words(panel({ ...state, saved: { ...state.saved, openSections: [] } }))

async function opened(answers: Parameters<typeof openStore>[0] = {}) {
  const panel = openStore(answers)
  await settle()
  panel.stop()
  return panel.store
}

test('the list groups by status, smallest first, with each issue ready to start', async () => {
  const { state } = await opened()
  const html = bodyView(state)
  assert.deepEqual(rows(html), [2, 3, 1])
  assert.match(words(html), /In progress 1 The picker on Safari #2 XS bug .* Backlog 1 Dark mode #3 A toggle switches the theme L ui app:web \+1/)
  assert.match(html, /data-action="start" data-value="2"/)
  assert.equal(titles(state), 'Web Favourites Issues Sessions Bots Commands')
})

test('text from GitHub, Orca and the person is never markup', async () => {
  const evil = '<img src=x onerror=alert(1)>"\''
  const { state } = await opened({
    'issues.load': () => ready({ project: { ...WEB, name: evil }, issues: [issue(1, { title: evil, labels: [evil, evil, evil], type: evil, milestone: evil, assignees: [evil], url: evil })], sessions: { 1: { ...SESSION, name: evil, branch: evil + 'b', agents: [{ ...SESSION.agents[0]!, title: evil, key: evil, agent: evil }] } } }),
    'project.active': () => ({ project: { ...WEB, name: evil }, sessions: {}, open: [openSession(evil, { title: evil, workspace: evil, branch: evil + 'b', project: evil, projectId: evil, agent: evil, subagents: [{ ...SESSION.agents[0]!, title: evil, key: evil, agent: evil }] })], bots: [{ worktreeId: evil, name: evil, picture: null }] }),
    'boardFields.load': () => ({ fields: ['Status', 'Size', evil], states: [evil], values: { 1: { Status: evil, Size: evil, [evil]: evil } } })
  })
  state.search = evil
  state.saved.fields = [LABELS_FIELD, 'Size', evil]
  state.error = evil
  state.startErrors[startKey(WEB, { number: 1 })] = evil
  state.saved.projects = [{ ...WEB, name: evil }]
  state.sessionError = evil
  state.saved.favourites = [evil]
  const all = { ...state, saved: { ...state.saved, scope: '', openSections: SECTIONS } }
  for (const html of [headView(state), bodyView(state), panel(all), panel({ ...all, saved: { ...all.saved, sessionsTab: 'bots' } }), ...(['project', 'prompt', 'filter', 'view'] as const).map((popover) => popoverView({ ...state, popover, toneOf: evil }))]) {
    assert.ok(html.length > 100)
    assert.equal(/<img src=x/.test(html), false)
    assert.equal(/="[^"]*"'/.test(html), false)
  }
})

test('a session shows its agents, one line for a worktree and branch of one name, and opens the agent at work', async () => {
  const session = { ...SESSION, agents: [{ key: 'main', title: 'Main', agent: 'codex', chat: false, working: false, subagents: [{ ...SESSION.agents[0]!, key: 'sub', title: 'Review' }] }] }
  const store = await opened({ 'issues.load': () => ready({ sessions: { 2: session } }) })
  store.toggleOpen(2)
  const html = bodyView(store.state)
  assert.match(html, /aria-label="Claude working on #2"><span class="signal live"/, 'a dot says it works')
  assert.match(words(html), /Codex Main Claude Review Worktree and branch issue-2 Open session/)
  assert.match(html, /data-part="sub">[^]*?Open session/)
  assert.equal(/data-action="start" data-value="2"/.test(html), false)
  // Lists kept by an older version have sessions without agents.
  const old = await opened({ 'issues.load': () => ready({ sessions: { 2: { worktreeId: 'w', name: 'old-tree' } as never } }) })
  assert.match(words(bodyView(old.state)), /old-tree Open worktree/)
})

test('the Sessions tab lists every open session by project, without a GitHub project too', async () => {
  const open = [
    openSession('a', { title: 'Tidy the notes', projectId: 'Notes', project: 'Notes', workspace: 'Vault', branch: null, agent: 'codex', state: 'waiting' }),
    openSession('b', { title: 'Fix the picker', issue: 2, state: 'working', workspace: 'issue-2', branch: 'fix/picker', subagents: [{ ...SESSION.agents[0]!, key: 'sub', title: 'Review' }] }),
    openSession('c', { title: 'Plan' })
  ]
  const store = await opened({ 'project.active': () => ({ project: null, sessions: {}, open, bots: [] }) })
  const text = () => words(contentOf(store.state, 'sessions'))
  assert.match(text(), /^Tidy the notes Waiting Notes \/ Vault Fix the picker #2 Working Web fix\/picker Claude Review Plan Web main$/)
  assert.match(contentOf(store.state, 'sessions'), /data-action="show-session" data-value="web::\/w\/main" data-part="sub"/)
  assert.match(titles(store.state), /^All projects /)
  store.pickProject('Notes')
  assert.match(text(), /^Tidy the notes Waiting Notes \/ Vault$/)
  // The project's last session closed: the list shows the others instead of nothing.
  store.update({ sessions: open.slice(1) })
  assert.match(text(), /^Fix the picker .* Plan /)
  store.update({ sessions: [] })
  assert.match(text(), /No open sessions/)
  assert.match(contentOf({ ...store.state, saved: { ...store.state.saved, sessions: null } }, 'sessions'), /Loading sessions/)
})

test('the Bots tab lists every bot with its sessions, which the Sessions tab leaves out', async () => {
  const inBot = { worktreeId: 'folder:1', workspace: 'Helper', branch: null, projectId: 'Bots', project: 'Bots', bot: true }
  const open = [openSession('a', { ...inBot, title: 'Helper', state: 'working' }), openSession('b', { ...inBot, title: 'Weekly check' }), openSession('c', { title: 'Plan' })]
  const store = await opened({ 'project.active': () => ({ project: WEB, sessions: {}, open, bots: [{ worktreeId: 'folder:2', name: 'Sweeper', picture: null }, { worktreeId: 'folder:1', name: 'Helper', picture: 'v1' }] }) })
  const bots = () => contentOf(store.state, 'bots')
  store.pickProject('Bots')
  assert.match(words(contentOf(store.state, 'sessions')), /^Plan Web main$/)
  assert.match(titles(store.state), /^All projects Favourites Issues in Web Sessions Bots Commands$/)
  assert.equal(words(bots()), 'Sweeper Helper Working Weekly check Helper')
  assert.match(bots(), /data-action="show-session" data-value="folder:2"/)
  store.update({ botPictures: { 'folder:1': { version: 'v1', src: 'data:image/webp;base64,AA"' } } })
  assert.equal(bots().match(/<img class="bot-img" alt="" src="data:image\/webp;base64,AA&quot;">/g)?.length, 2)
  assert.equal(bots().match(/<svg class="icon bot-img"/g)?.length, 1)
  // A star is the bot's, so it holds with no session open, and shows once for several.
  assert.match(bots(), /data-value="folder:2" aria-pressed="false" title="Add Sweeper to favourites"/)
  store.toggleFavourite('folder:2')
  store.toggleFavourite('folder:1')
  assert.equal(words(contentOf(store.state, 'favourites')), 'Sweeper Helper Working')
  assert.match(contentOf(store.state, 'favourites'), /data-value="folder:1" data-part="a"/)
  store.update({ sessions: open.slice(0, 2) })
  assert.match(words(contentOf(store.state, 'sessions')), /No open sessions/)
  store.update({ bots: [] })
  assert.match(words(bots()), /No bots/)
  store.update({ bots: null })
  assert.match(words(bots()), /Loading bots/)
})

test('an empty list says why, and only claims what the loaded issues show', async () => {
  const store = await opened({ 'issues.load': () => ready({ sessions: { 2: SESSION } }) })
  store.set({ search: 'nothing like this' })
  assert.match(words(bodyView(store.state)), /No issues match Clear search and filters/)
  store.state.list = ready({ partial: true })
  assert.match(words(bodyView(store.state)), /Looking through the rest of the issues/)
  store.state.list = ready({ issues: [] })
  assert.match(words(bodyView(store.state)), /No open issues acme\/web has no open issues/)
})

test('without a list the panel says what is going on, and the feedback links and the commands stay but over a form, which takes the place of the sections', async () => {
  const { state } = await opened({ 'project.active': () => ({ project: null, sessions: {}, open: [], bots: [] }) })
  assert.match(words(bodyView(state)), /No GitHub repository/)
  assert.match(bodyView({ ...state, list: null }), /Loading issues/)
  assert.match(bodyView({ ...state, list: null, error: 'Broken.' }), /Broken\.[^]*Try again/)
  assert.match(footView(state), /Commands[^]*data-action="feature"[^]*data-action="bug"/)
  const form = { ...state, workflows: { ...state.workflows, mode: 'edit' as const } }
  for (const view of [state, form]) {
    assert.match(headView(view), /app-logo[^]*?<\/svg><(button|div) class="project/, 'the logo is outside the dropdown')
  }
  assert.equal(footView(form), '')
  assert.equal(/data-action="(section|bug)"/.test(bodyView(form)), false)
  assert.match(words(popoverView({ ...state, popover: 'project' })), /All projects A API W Web$/)
})

test('a long list draws a page at a time, and the filters reach its oldest issue', async () => {
  const many = Array.from({ length: ISSUES_PER_PAGE + 30 }, (_, i) => issue(500 - i))
  const store = await opened({ 'issues.load': () => ready({ issues: many, truncated: true }), 'boardFields.load': () => ({ ...BOARD, truncated: true }) })
  const html = bodyView(store.state)
  assert.equal(rows(html).length, ISSUES_PER_PAGE)
  assert.match(words(html), /30 more issues Showing the newest 130 open issues\..* Board fields did not load for the oldest/)
  store.set({ search: '#371' })
  assert.deepEqual(rows(bodyView(store.state)), [371])
})

test('collapsed groups past the page keep their headers and are not counted as more', async () => {
  const many = Array.from({ length: ISSUES_PER_PAGE + 5 }, (_, i) => issue(i + 1, { type: 'Bug' }))
  const { state } = await opened({ 'issues.load': () => ready({ issues: [...many, issue(900, { type: 'Task' })] }) })
  Object.assign(state.saved, { group: 'type', collapsed: ['type|=Task'] })
  assert.match(words(bodyView(state)), /Bug 105 .* Task 1 Show more 5 more issues/)
})

test('a collapsed group keeps its header', async () => {
  const { state } = await opened()
  state.saved.collapsed = ['status|=Backlog']
  assert.deepEqual(rows(bodyView(state)), [2, 1])
  assert.match(words(bodyView(state)), /Backlog/)
  // While it closes, its rows still show but cannot be used.
  state.closingGroups.add('status|=Backlog')
  assert.match(bodyView(state), /aria-expanded="false"[^]*data-key="rows-status\|=Backlog" inert>[^]*data-n="3"/)
})

test('filters show as chips and a count, and a filter with many values shows them all on request', async () => {
  const store = await opened({ 'issues.load': () => ready({ issues: Array.from({ length: 60 }, (_, i) => issue(i + 1, { labels: [`label-${i}`] })) }) })
  store.toggleFilter('labels', '=label-59')
  store.set({ popover: 'filter' })
  assert.match(bodyView(store.state), /Remove label-59 filter/)
  const html = popoverView(store.state)
  assert.match(html, /Show all 60/)
  assert.match(html, /data-value="=label-59" data-filter="labels" aria-pressed="true"/, 'a picked value shows past the limit')
  assert.match(words(html), /Show 1 of 60 issues$/)
  store.state.allOptions.add('labels')
  assert.equal(popoverView(store.state).match(/data-filter="labels"/g)?.length, 60)
})

test('View offers the board fields, and marks one no issue has', async () => {
  const { state } = await opened({ 'boardFields.load': () => ({ ...BOARD, fields: ['Status', 'Size', 'Estimate'] }) })
  const html = popoverView({ ...state, popover: 'view', toneOf: LABELS_FIELD })
  assert.match(words(html), /Labels .*Status Size .*Estimate No values Agent/)
  assert.match(html, /By label/)
})

test('a label keeps its colour', () => {
  assert.deepEqual([labelTone('app:web'), labelTone('pkg:core'), labelTone('bug')], ['blue', 'violet', 'berry'])
  assert.equal(labelTone('performance'), labelTone('performance'))
})

test('the sections show the selected project, except the commands, which are those of every project', async () => {
  const open = [openSession('a'), openSession('b', { projectId: 'Notes', project: 'Notes' })]
  const look = { color: '#14b8a6', icon: { type: 'symbol', name: 'Box' } } as const
  const command = (id: string, projectId: string) => ({ id, name: id, steps: ['ls'], projectId, url: null, up: id === 'y', terminal: null })
  const store = await opened({
    'project.active': () => ({ project: WEB, sessions: {}, open, bots: [] }),
    'workflows.load': () => ({ workflows: [command('x', WEB.id), command('y', 'idle')], projects: [{ id: WEB.id, name: 'Web', path: '/w', ...look }, { id: 'idle', name: 'Idle', path: '/i' }] })
  })
  assert.equal(titles(store.state), 'Web Favourites Issues Sessions Bots Commands Running', 'one of the two commands runs')
  assert.deepEqual([...contentOf(store.state, 'workflows').matchAll(/data-key="workflow-(\w)"/g)].map(([, id]) => id), ['x', 'y'], 'the commands of every project')
  store.set({ popover: 'project' })
  const list = popoverView(store.state)
  assert.equal(words(list), 'Switch project All projects Web I Idle A API Notes')
  assert.ok(list.includes(projectLogo({ name: 'Web', ...look })), 'with the icons of Orca')
  // One without a GitHub repository has no issues.
  store.pickProject('idle')
  assert.equal(titles(store.state), 'Idle Favourites Issues Sessions Bots Commands Running')
  assert.match(words(contentOf(store.state, 'sessions')), /No open sessions in this project Show all projects/)
  assert.match(words(contentOf(store.state, 'all')), /^No GitHub repository Idle has no issues to show/)
  // The issues are always one project's, so they keep the last one and say which it is.
  store.pickProject('')
  assert.equal(titles(store.state), 'All projects Favourites Issues in Web Sessions Bots Commands Running')
  store.pickProject(API.id)
  assert.match(titles(store.state), /^API Favourites Issues (?!in )/)
})

test('a project shows the icon it has in Orca, in its colour', () => {
  const box = projectLogo({ name: 'X', color: '#14b8a6', icon: { type: 'symbol', name: 'Box' } })
  assert.match(box, /--tone:#14b8a6[^]*<svg/)
  assert.notEqual(box, projectLogo({ name: 'X', color: '#14b8a6', icon: { type: 'symbol', name: 'Layers' } }))
  assert.equal(projectLogo({ name: 'X', icon: { type: 'symbol', name: 'constructor' } }), projectLogo({ name: 'X', icon: { type: 'symbol', name: 'Folder' } }))
  assert.match(projectLogo({ name: 'X', icon: { type: 'emoji', emoji: '🚀' } }), />🚀</)
  assert.match(projectLogo({ name: 'X', icon: { type: 'letters', text: '<b' } }), />&lt;b</)
  assert.match(projectLogo({ name: 'web', color: '#737373' }), /class="logo" aria-hidden="true">W</)
  const picture = { name: 'X', icon: { type: 'picture', version: 'v1' } } as const
  assert.match(projectLogo(picture, 'data:image/webp;base64,AA"'), /<img src="data:image\/webp;base64,AA&quot;"/)
  assert.match(projectLogo(picture), /<svg/, 'a folder until it is there')
})

test('every issue without board fields shows in one list', async () => {
  const { state } = await opened({ 'boardFields.load': () => ({ fields: [], states: [], values: {} }) })
  assert.deepEqual(rows(bodyView(state)), ISSUES.map((i) => i.number))
  assert.equal(/class="group"/.test(bodyView(state)), false)
  assert.equal(/>Status</.test(popoverView({ ...state, popover: 'filter' })), false)
})

test('the theme button shows the current theme, and one press back to the theme of Orca follows it again', async () => {
  const store = await opened()
  store.set({ orcaTheme: 'dark' })
  assert.match(headView(store.state), /Switch to light theme/)
  store.toggleTheme()
  assert.equal(store.state.saved.theme, 'light')
  assert.match(headView(store.state), /Switch to dark theme/)
  store.toggleTheme()
  assert.equal(store.state.saved.theme, null)
  store.set({ orcaTheme: 'light' })
  assert.match(headView(store.state), /Switch to dark theme/)
})

test('favourite sessions show in the order they were added, while they are open', async () => {
  const open = [openSession('a', { title: 'Plan' }), openSession('b', { title: 'Fix', project: 'API', projectId: 'api', state: 'working' }), openSession('c')]
  const first = openStore({ 'project.active': () => ({ project: WEB, sessions: {}, open, bots: [] }) })
  await settle()
  first.stop()
  const { store } = first
  const favourites = () => words(contentOf(store.state, 'favourites'))
  assert.equal(favourites(), 'Star a session or bot to keep it here.')
  store.toggleFavourite('b')
  store.toggleFavourite('a')
  assert.equal(favourites(), 'Fix Working Plan')
  store.pickProject('')
  assert.match(contentOf(store.state, 'sessions'), /data-value="b" aria-pressed="true" title="Remove Fix from favourites"/)
  assert.match(contentOf(store.state, 'sessions'), /data-value="c" aria-pressed="false" title="Add Session c to favourites"/)
  // One that closed is hidden, and shows in its place again when it is back.
  store.update({ sessions: open.slice(0, 1) })
  assert.equal(favourites(), 'Plan')
  store.update({ sessions: open })
  store.toggleFavourite('a')
  assert.equal(favourites(), 'Fix Working')
  const next = openStore({}, first.kept)
  next.stop()
  assert.deepEqual(next.store.state.saved.favourites, ['b'])
})

test('a session whose workspace has other tabs says so by its icon, in the sessions and the favourites', async () => {
  const open = [openSession('a', { title: 'Plan', otherTabs: true }), openSession('b', { title: 'Fix' }), openSession('c', { title: 'Look', agent: 'gemini', otherTabs: true })]
  const store = await opened({ 'project.active': () => ({ project: WEB, sessions: {}, open, bots: [] }) })
  open.forEach(({ key }) => store.toggleFavourite(key))
  for (const html of [contentOf(store.state, 'sessions'), contentOf(store.state, 'favourites')]) {
    assert.deepEqual([...html.matchAll(/<span class="(tabs-img[^"]*)">/g)].map(([, name]) => name), ['tabs-img claude', 'tabs-img'])
    assert.match(html, /title="Open the workspace of Plan, which has several tabs open"/)
    assert.match(html, /title="Open Fix/)
  }
})

test('every section opens and closes, any number at a time, and stays so the next time', async () => {
  const first = openStore({ 'project.active': () => ({ project: WEB, sessions: {}, open: [openSession('a', { title: 'Plan' })], bots: [] }) })
  await settle()
  first.stop()
  const { store } = first
  const open = (state: State) => [...panel(state).matchAll(/data-action="section" data-value="(\w+)" aria-expanded="true"/g)].map(([, id]) => id)
  assert.deepEqual(open(store.state), ['favourites', 'all', 'sessions'])
  assert.match(bodyView(store.state), /data-value="prompt"/)
  store.update({ openSections: ['sessions', 'workflows'] })
  assert.deepEqual(open(store.state), ['sessions', 'workflows'])
  assert.deepEqual(rows(bodyView(store.state)), [])
  assert.equal(/data-value="prompt"/.test(bodyView(store.state)), false, 'the prompt goes with its section')
  // While one closes, its rows still show but cannot be used.
  store.state.closingSections.add('all')
  assert.match(bodyView(store.state), /data-key="section-content" inert>[^]*data-n="3"/)
  const next = openStore({}, first.kept)
  next.stop()
  assert.deepEqual(open(next.store.state), ['sessions', 'workflows'])
})

test('the sessions section shows one tab at a time, and the same one the next time', async () => {
  const first = openStore({ 'project.active': () => ({ project: WEB, sessions: {}, open: [openSession('a', { title: 'Plan' })], bots: [{ worktreeId: 'folder:1', name: 'Helper', picture: null }] }) })
  await settle()
  first.stop()
  const { state, update } = first.store
  const selected = (of: State) => /id="(\w+)-tab"[^>]*aria-selected="true"/.exec(bodyView(of))?.[1]
  assert.equal(selected(state), 'sessions')
  assert.equal(/Helper/.test(bodyView(state)), false)
  update({ sessionsTab: 'bots' })
  assert.equal(selected(state), 'bots')
  assert.match(bodyView(state), /Helper/)
  assert.equal(/Plan/.test(bodyView(state)), false)
  const next = openStore({}, first.kept)
  next.stop()
  assert.equal(selected(next.store.state), 'bots')
})

test('an open row continues its labels where the count was, and the details do not repeat them', async () => {
  const store = await opened()
  const row = () => bodyView(store.state).match(/data-n="3"[^]*?<\/article>/)![0]
  assert.match(words(row()), /L ui app:web \+1 /)
  store.toggleOpen(3)
  assert.match(words(row()), /L ui app:web a11y /)
  assert.equal(/data-part="more"/.test(row()), false)
  assert.equal(row().match(/>a11y</g)?.length, 1)
  store.update({ fields: [] })
  assert.equal(row().match(/>a11y</g)?.length, 1, 'labels off the row show in the details')
})
