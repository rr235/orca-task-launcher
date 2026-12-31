import { assert, test } from 'orca/testing'
import { bodyView, footView, headView, labelTone, popoverView } from './view'
import { projectLogo } from './project-view'
import { workflowProjects } from './workflow-form-view'
import { ISSUES_PER_PAGE, LABELS_FIELD, startKey, type Section, type State } from './store'
import { API, BOARD, issue, ISSUES, openSession, openStore, ready, SESSION, settle, WEB } from './testing'

/** The words a view shows, without its tags. */
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const rows = (html: string) => [...html.matchAll(/data-n="(\d+)"/g)].map(([, n]) => Number(n))

const SECTIONS: Section[] = ['favourites', 'bots', 'sessions', 'all', 'workflows']
const panel = (state: State) => headView(state) + bodyView(state) + footView(state)
/** What the section shows when it is the only one open. */
const contentOf = (state: State, section: Section) => {
  const view = { ...state, saved: { ...state.saved, openSections: [section] } }
  return /<div class="section-body">([^]*?)<\/div><\/div><\/section>/.exec(panel(view))?.[1] ?? ''
}
/** The titles of the panel and its sections, all closed. */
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
  assert.equal(titles(state), 'Favourites Bots Sessions New Issues Commands New')
})

test('text from GitHub, Orca and the person is never markup', async () => {
  const evil = '<img src=x onerror=alert(1)>"\''
  const { state } = await opened({
    'issues.load': () => ready({ project: { ...WEB, name: evil }, issues: [issue(1, { title: evil, labels: [evil, evil, evil], type: evil, milestone: evil, assignees: [evil], url: evil })], sessions: { 1: { ...SESSION, name: evil, branch: evil + 'b', agents: [{ ...SESSION.agents[0]!, title: evil, key: evil, agent: evil }] } } }),
    'project.active': () => ({ project: { ...WEB, name: evil }, sessions: {}, open: [openSession(evil, { title: evil, workspace: evil, branch: evil + 'b', project: evil, agent: evil, subagents: [{ ...SESSION.agents[0]!, title: evil, key: evil, agent: evil }] })], bots: [{ worktreeId: evil, name: evil, picture: null }] }),
    'boardFields.load': () => ({ fields: ['Status', 'Size', evil], states: [evil], values: { 1: { Status: evil, Size: evil, [evil]: evil } } })
  })
  state.search = evil
  state.saved.fields = [LABELS_FIELD, 'Size', evil]
  state.error = evil
  state.startErrors[startKey(WEB, { number: 1 })] = evil
  state.saved.projects = [{ ...WEB, name: evil }]
  state.sessionError = evil
  state.saved.favourites = [evil]
  const all = { ...state, saved: { ...state.saved, openSections: SECTIONS } }
  for (const html of [bodyView(state), panel(all), ...(['project', 'prompt', 'filter', 'view'] as const).map((popover) => popoverView({ ...state, popover, toneOf: evil }))]) {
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

test('the Sessions section lists every open session by project, without a GitHub project too', async () => {
  const open = [
    openSession('a', { title: 'Tidy the notes', project: 'Notes', workspace: 'Vault', branch: null, agent: 'codex', state: 'waiting' }),
    openSession('b', { title: 'Fix the picker', issue: 2, state: 'working', workspace: 'issue-2', branch: 'fix/picker', subagents: [{ ...SESSION.agents[0]!, key: 'sub', title: 'Review' }] }),
    openSession('c', { title: 'Plan' })
  ]
  const store = await opened({ 'project.active': () => ({ project: null, sessions: {}, open, bots: [] }) })
  const text = () => words(contentOf(store.state, 'sessions'))
  assert.match(text(), /^Tidy the notes 1 Waiting Notes \/ Vault Fix the picker #2 Working Web fix\/picker Claude Review Plan Web main$/)
  assert.match(contentOf(store.state, 'sessions'), /data-action="show-session" data-value="web::\/w\/main" data-part="sub"/)
  store.pickProject(API.id)
  assert.match(text(), /^Tidy the notes .* Fix the picker .* Plan /, 'whichever project the issues are of')
  store.update({ sessions: [] })
  assert.match(text(), /No open sessions/)
  assert.match(contentOf({ ...store.state, saved: { ...store.state.saved, sessions: null } }, 'sessions'), /Loading sessions/)
})

test('the Bots section lists every bot with its sessions, which the Sessions section leaves out', async () => {
  const inBot = { worktreeId: 'folder:1', workspace: 'Helper', branch: null, project: 'Bots', bot: true }
  const open = [openSession('a', { ...inBot, title: 'Helper', state: 'working' }), openSession('b', { ...inBot, title: 'Weekly check' }), openSession('c', { title: 'Plan' }), openSession('d', { ...inBot, bot: false, forked: true, title: 'Helper', state: 'waiting' })]
  const store = await opened({ 'project.active': () => ({ project: WEB, sessions: {}, open, bots: [{ worktreeId: 'folder:2', name: 'Sweeper', picture: null }, { worktreeId: 'folder:1', name: 'Helper', picture: 'v1' }] }) })
  const bots = () => contentOf(store.state, 'bots')
  assert.equal(words(contentOf(store.state, 'sessions')), 'Plan Web main Helper Fork 1 Waiting Bots', 'a fork of a bot is a session, marked as one')
  assert.equal(words(bots()), 'Sweeper Helper Working Weekly check Helper')
  assert.match(bots(), /data-action="show-session" data-value="folder:2"/)
  store.update({ botPictures: { 'folder:1': { version: 'v1', src: 'data:image/webp;base64,AA"' } } })
  assert.equal(bots().match(/<img class="bot-img" alt="" src="data:image\/webp;base64,AA&quot;">/g)?.length, 2)
  assert.equal(bots().match(/<svg class="icon bot-img"/g)?.length, 1)
  assert.deepEqual(contentOf(store.state, 'sessions').match(/class="(bot|agent)-img"/g), ['class="agent-img"', 'class="bot-img"'], 'the fork has the picture of its bot')
  // What each bot is for shows under its name, with a session open or not, and only here.
  store.update({ bots: [{ worktreeId: 'folder:2', name: 'Sweeper', picture: null, description: 'Sweeps <old> branches' }, { worktreeId: 'folder:1', name: 'Helper', picture: 'v1', description: 'Helps out' }] })
  assert.equal(words(bots()), 'Sweeper Sweeps &lt;old&gt; branches Helper Working Helps out Weekly check Helps out Helper')
  assert.equal(words(contentOf(store.state, 'sessions')), 'Plan Web main Helper Fork 1 Waiting Bots')
  // A star is the bot's, so it holds with no session open, and shows once for several.
  assert.match(bots(), /data-value="folder:2" aria-pressed="false" title="Add Sweeper to favourites"/)
  store.toggleFavourite('folder:2')
  store.toggleFavourite('folder:1')
  assert.equal(words(contentOf(store.state, 'favourites')), 'Sweeper Helper Working')
  assert.match(contentOf(store.state, 'favourites'), /data-value="folder:1" data-part="a"/)
  store.toggleFavourite('d')
  assert.equal(words(contentOf(store.state, 'favourites')), 'Sweeper Helper Working Helper Fork 1 Waiting')
  store.update({ sessions: open.slice(0, 2) })
  assert.match(words(contentOf(store.state, 'sessions')), /No open sessions/)
  store.update({ bots: [] })
  assert.match(words(bots()), /A bot you add in Orca/)
  store.update({ bots: null })
  assert.match(words(bots()), /Loading bots/)
})

test('a session the person has not opened is bold, and one that needs them has a count', async () => {
  const inBot = { worktreeId: 'folder:1', workspace: 'Helper', branch: null, project: 'Bots', bot: true }
  const asks = { key: 'sub', title: 'Review', agent: 'codex', chat: false, working: false, waiting: true }
  const open = [
    openSession('a', { title: 'Read' }),
    openSession('b', { title: 'Finished', unread: true }),
    openSession('c', { title: 'Asks', unread: true, state: 'waiting', subagents: [asks] }),
    openSession('d', { title: 'Delegates', state: 'working', subagents: [asks] }),
    openSession('e', { ...inBot, title: 'Helper', unread: true, state: 'waiting' }),
    openSession('f', { ...inBot, title: 'Weekly check', state: 'waiting' })
  ]
  const bots = [{ worktreeId: 'folder:1', name: 'Helper', picture: null }, { worktreeId: 'folder:2', name: 'Sweeper', picture: null, unread: true as const }]
  const store = await opened({ 'project.active': () => ({ project: WEB, sessions: {}, open, bots }) })
  const names = (html: string) => [...html.matchAll(/<span class="(?:open-name|favourite-title) unread">([^<]*)/g)].map((m) => m[1])
  const counts = (html: string) => [...html.matchAll(/<span class="needs"[^>]*><span>(\d+)/g)].map((m) => m[1])
  assert.deepEqual(names(contentOf(store.state, 'sessions')), ['Finished', 'Asks'])
  assert.deepEqual(counts(contentOf(store.state, 'sessions')), ['2', '1'], 'with the sessions it started, at work itself or not')
  assert.deepEqual(names(contentOf(store.state, 'bots')), ['Helper', 'Sweeper'], 'a bot without an open session too')
  for (const key of ['a', 'b', 'd', 'folder:1', 'folder:2']) {
    store.toggleFavourite(key)
  }
  assert.deepEqual(names(contentOf(store.state, 'favourites')), ['Finished', 'Helper', 'Sweeper'])
  assert.deepEqual(counts(contentOf(store.state, 'favourites')), ['1', '2'], 'a bot counts all its sessions')
  const opens = () => /data-value="folder:1" data-part="([^"]*)"/.exec(contentOf(store.state, 'favourites'))?.[1]
  store.update({ sessions: [openSession('g', inBot), openSession('h', { ...inBot, unread: true })] })
  assert.equal(opens(), 'h', 'a bot opens its unread session')
  store.update({ sessions: [openSession('g', { ...inBot, unread: true }), openSession('h', { ...inBot, subagents: [asks] })] })
  assert.equal(opens(), 'h', 'and before it, the one its count is of')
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

test('without a list the panel says what is going on, and the feedback links and the commands stay', async () => {
  const { state } = await opened({ 'project.active': () => ({ project: null, sessions: {}, open: [], bots: [] }) })
  assert.match(words(bodyView(state)), /No GitHub repository/)
  assert.match(bodyView({ ...state, list: null }), /Loading issues/)
  assert.match(bodyView({ ...state, list: null, error: 'Broken.' }), /Broken\.[^]*Try again/)
  assert.match(footView(state), /Commands[^]*data-value="feature"[^]*data-value="bug"/)
  assert.match(words(popoverView({ ...state, popover: 'project' })), /^A API W Web$/)
  // The dropdown is there to pick one, and the prompt waits for a project.
  assert.match(words(bodyView(state)), /Issues Select a project No GitHub repository/)
  assert.equal(/data-value="prompt"/.test(bodyView(state)), false)
  assert.match(words(popoverView({ ...state, popover: 'project', saved: { ...state.saved, projects: [] } })), /No project in Orca has a GitHub repository/)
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

test('a label with a known prefix or name has its own colour', () => {
  assert.deepEqual([labelTone('app:web'), labelTone('pkg:core'), labelTone('bug')], ['blue', 'violet', 'berry'])
})

test('the issues are those of the project in their dropdown, and the commands those of every project', async () => {
  const look = { color: '#14b8a6', icon: { type: 'symbol', name: 'Box' } } as const
  const command = (id: string, projectId: string) => ({ id, name: id, steps: ['ls'], projectId, url: null, up: id === 'y', terminal: null })
  const store = await opened({
    'projects.list': () => [{ ...WEB, ...look }, API],
    'issues.load': ({ projectId }) => ready(projectId === API.id ? { project: API, issues: [issue(70)] } : {}),
    'workflows.load': () => ({ workflows: [command('x', WEB.id), command('y', 'idle')], projects: [{ id: WEB.id, name: 'Web', path: '/w' }, { id: 'idle', name: 'Idle', path: '/i' }] })
  })
  assert.equal(titles(store.state), 'Favourites Bots Sessions New Issues Commands Running New', 'one of the two commands runs')
  assert.deepEqual([...contentOf(store.state, 'workflows').matchAll(/data-key="workflow-(\w)"/g)].map(([, id]) => id), ['x', 'y'], 'the commands of every project')
  assert.match(contentOf(store.state, 'all'), /class="project" [^>]*data-value="project"[^]*?>Web<[^]*?data-value="prompt"[^]*?data-key="controls"/, 'the prompt stands beside the project')
  store.set({ popover: 'project' })
  const list = popoverView(store.state)
  assert.equal(words(list), 'A API Web', 'by name, whatever their order in Orca')
  assert.ok(list.includes(projectLogo({ name: 'Web', ...look })), 'with the icons of Orca')
  store.pickProject(API.id)
  await settle()
  assert.match(words(contentOf(store.state, 'all')), /^A API /)
  assert.deepEqual(rows(contentOf(store.state, 'all')), [70])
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
  assert.match(footView(store.state), /Switch to light theme/)
  store.toggleTheme()
  assert.equal(store.state.saved.theme, 'light')
  assert.match(footView(store.state), /Switch to dark theme/)
  store.toggleTheme()
  assert.equal(store.state.saved.theme, null)
  store.set({ orcaTheme: 'light' })
  assert.match(footView(store.state), /Switch to dark theme/)
})

test('favourite sessions show in the order they were added, while they are open', async () => {
  const open = [openSession('a', { title: 'Plan' }), openSession('b', { title: 'Fix', project: 'API', state: 'working' }), openSession('c')]
  const first = openStore({ 'project.active': () => ({ project: WEB, sessions: {}, open, bots: [] }) })
  await settle()
  first.stop()
  const { store } = first
  const favourites = () => words(contentOf(store.state, 'favourites'))
  assert.equal(favourites(), 'Star a session or bot to keep it here.')
  store.toggleFavourite('b')
  store.toggleFavourite('a')
  assert.equal(favourites(), 'Fix Working Plan')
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

test('a favourite moves to the place of another, past one that is closed, and stays there', async () => {
  const open = [openSession('a', { title: 'Plan' }), openSession('c', { title: 'Fix' })]
  const first = openStore({ 'project.active': () => ({ project: WEB, sessions: {}, open, bots: [] }) })
  await settle()
  first.stop()
  const { store } = first
  store.update({ favourites: ['a', 'closed', 'c'] })
  assert.equal(contentOf(store.state, 'favourites').match(/draggable="true" data-item=/g)?.length, 2)
  store.moveFavourite('a', 2)
  assert.deepEqual(store.state.saved.favourites, ['closed', 'c', 'a'])
  assert.equal(words(contentOf(store.state, 'favourites')), 'Fix Plan')
  const next = openStore({}, first.kept)
  next.stop()
  assert.deepEqual(next.store.state.saved.favourites, ['closed', 'c', 'a'])
  store.startRename('favourites:a')
  assert.equal(contentOf(store.state, 'favourites').match(/draggable="true"/g)?.length, 1, 'the row with the name field does not drag')
})

test('a session moves to the place of another, past a bot and one that closed, and stays there', async () => {
  const bot = openSession('b', { title: 'Helper', worktreeId: 'folder:1', workspace: 'Helper', bot: true })
  const open = [openSession('a', { title: 'Plan' }), bot, openSession('c', { title: 'Fix' }), openSession('d', { title: 'Look' })]
  const answers = { 'project.active': () => ({ project: WEB, sessions: {}, open, bots: [{ worktreeId: 'folder:1', name: 'Helper', picture: null }] }) }
  const first = openStore(answers)
  await settle()
  first.stop()
  const { store } = first
  const order = (state: State) => [...contentOf(state, 'sessions').matchAll(/draggable="true" data-item="(\w)"/g)].map((m) => m[1])
  assert.deepEqual(order(store.state), ['a', 'c', 'd'])
  assert.doesNotMatch(contentOf(store.state, 'bots'), /draggable|sortable/)
  store.update({ sessionOrder: ['a', 'closed', 'b', 'c', 'd'] })
  store.moveSession('a', 'c')
  assert.deepEqual(order(store.state), ['c', 'a', 'd'])
  store.moveSession('d', 'c')
  assert.deepEqual(order(store.state), ['d', 'c', 'a'])
  assert.deepEqual(store.state.saved.sessionOrder, ['closed', 'b', 'd', 'c', 'a'])
  // Orca's next answer, in its own order, does not move them back.
  const next = openStore(answers, first.kept)
  await settle()
  next.stop()
  assert.deepEqual(order(next.store.state), ['d', 'c', 'a'])
  store.startRename('sessions:a')
  assert.deepEqual(order(store.state), ['d', 'c'], 'the row with the name field does not drag')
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

test('a session shows the icon of its project, and as a favourite after the title', async () => {
  const picture = { id: 'repo:notes', icon: { type: 'picture', version: 'v1' } } as const
  const open = [openSession('a', { title: 'Plan', otherTabs: true, projectLook: { id: WEB.id, color: '#f6c945' } }), openSession('b', { title: 'Fix', project: 'Notes', projectLook: picture }), openSession('c', { title: 'Loose' })]
  const store = await opened({ 'project.active': () => ({ project: WEB, sessions: {}, open, bots: [] }), 'project.picture': () => 'notes' })
  open.forEach(({ key }) => store.toggleFavourite(key))
  await settle()
  assert.equal(store.state.saved.projectPictures['repo:notes']?.src, 'small notes', 'also of a project that is not on GitHub')
  const sessions = contentOf(store.state, 'sessions')
  assert.match(sessions, />Plan<\/span><span class="logo" style="--tone:#f6c945" aria-hidden="true">W<\/span><\/span><span class="path"><svg[^]*?<\/svg><span>Web<\/span><\/span><span class="path"><svg[^]*?<\/svg><span>main</)
  assert.match(sessions, />Fix<\/span><span class="logo picture" aria-hidden="true"><img src="small notes" alt=""><\/span><\/span><span class="path"><svg[^]*?<\/svg><span>Notes</)
  const favourites = contentOf(store.state, 'favourites')
  assert.match(favourites, /<span class="tabs-img claude"><img[^>]*><\/span><span class="favourite-title">Plan<\/span><span class="logo"[^>]*>W<\/span>/)
  assert.match(favourites, /<img class="agent-img"[^>]*><span class="favourite-title">Loose<\/span><\/button>/, 'without a project, nothing follows the title')
})

test('a right-click offers to rename a session, in the row it was made on, and not a bot', async () => {
  const open = [openSession('t:a', { title: 'Plan' }), openSession('t:b', { worktreeId: 'folder:1', bot: true })]
  const store = await opened({ 'project.active': () => ({ project: WEB, sessions: {}, open, bots: [{ worktreeId: 'folder:1', name: 'Helper', picture: null }] }) })
  store.toggleFavourite('t:a')
  store.toggleFavourite('folder:1')
  const menus = (id: Section) => [...contentOf(store.state, id).matchAll(/data-menu="([^"]*)"/g)].map(([, row]) => row)
  assert.deepEqual([menus('favourites'), menus('sessions')], [['favourites:t:a'], ['sessions:t:a']])
  assert.match(popoverView({ ...store.state, popover: 'session:favourites:t:a' }), /role="menuitem"[^>]*data-action="rename" data-value="favourites:t:a"/)
  store.startRename('favourites:t:a')
  assert.match(contentOf(store.state, 'favourites'), /<div class="favourite-main">[^]*<input class="rename"[^>]*value="Plan"/)
  assert.equal(/class="rename"/.test(contentOf(store.state, 'sessions')), false)
  assert.deepEqual(menus('bots'), [])
})

test('every section opens and closes, any number at a time, and stays so the next time', async () => {
  const first = openStore({ 'project.active': () => ({ project: WEB, sessions: {}, open: [openSession('a', { title: 'Plan' })], bots: [] }) })
  await settle()
  first.stop()
  const { store } = first
  const open = (state: State) => [...panel(state).matchAll(/data-action="section" data-value="(\w+)" aria-expanded="true"/g)].map(([, id]) => id)
  assert.deepEqual(open(store.state), ['favourites', 'bots', 'sessions', 'all'])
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

test('the bots of a panel last opened when they were a tab open as its sessions section was', () => {
  const sections = (openSections: Section[]) => {
    const next = openStore({}, new Map<string, unknown>([['view', { openSections, sessionsTab: 'sessions' }]]))
    next.stop()
    assert.equal('sessionsTab' in next.store.state.saved, false)
    return next.store.state.saved.openSections
  }
  assert.deepEqual(sections(['sessions', 'all']), ['sessions', 'all', 'bots'])
  assert.deepEqual(sections(['all']), ['all'])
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

test('a new session lists the projects by name', async () => {
  const project = (name: string) => ({ id: name, name, workspaces: [{ id: `${name}-main`, name: 'main' }] })
  const store = await opened({ 'session.choices': () => ({ projects: ['Web 10', 'notes', 'Web 2', 'API'].map(project), agents: [{ id: 'claude', name: 'Claude' }], workspaceId: 'notes-main', agent: 'claude' }) })
  await store.newSession.load()
  store.newSession.set({ list: 'project' })
  const list = popoverView({ ...store.state, popover: 'new-session' })
  assert.deepEqual([...list.matchAll(/data-action="new-pick" data-value="([^"]*)"/g)].map(([, id]) => id), ['API', 'notes', 'Web 2', 'Web 10'])
})

test('the form of a command lists the projects by name', async () => {
  const { state } = await opened()
  const projects = ['Web', 'notes', 'API'].map((name) => ({ id: name, name, path: `/${name}` }))
  const draft = { name: '', steps: [''], projectId: 'Web', url: '', layout: 'side-by-side' as const, newTab: false }
  const list = workflowProjects({ ...state, workflows: { ...state.workflows, projects, draft, choosingProject: true } })
  assert.equal(words(list), 'A API N notes W Web')
})

test('a new session in a folder without Git offers no branch', async () => {
  const choices = (workspaces: { id: string; name: string }[], folder?: true) => ({ projects: [{ id: 'p', name: 'Notes', ...(folder ? { folder } : {}), workspaces }], agents: [{ id: 'claude', name: 'Claude' }], workspaceId: 'a', agent: 'claude' })
  const main = { id: 'a', name: 'main' }
  const form = async (answer: ReturnType<typeof choices>) => {
    const store = await opened({ 'session.choices': () => answer })
    await store.newSession.load()
    store.newSession.set({ list: 'workspace' })
    return popoverView({ ...store.state, popover: 'new-session' })
  }
  assert.match(await form(choices([main])), /data-value="workspace".*New branch/s)
  assert.equal(/class="new-choice"[^>]*data-value="workspace"/.test(await form(choices([main], true))), false)
  const several = await form(choices([main, { id: 'b', name: 'drafts' }], true))
  assert.match(several, /data-value="workspace".*drafts/s)
  assert.equal(several.includes('New branch'), false)
})
