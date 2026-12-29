import { assert, test } from 'orca/testing'
import type { BoardFields, IssueList, ProjectRef } from '../protocol'
import { bugReportUrl, CACHED_ISSUES, filtersOf, startKey, templateOf } from './store'
import { NEW_BRANCH } from './new-session-store'
import { API, openSession, BOARD, held, issue, ISSUES, openStore, ready, SESSION, settle, WEB, type Panel } from './testing'

const count = (panel: Panel, name: string) => panel.calls.filter(([n]) => n === name).length
const numbers = (panel: Panel) => (panel.store.state.list?.kind === 'ready' ? panel.store.state.list.issues.map((i) => i.number) : panel.store.state.list?.kind)
const forProject = ({ projectId }: { projectId: string }): IssueList => (projectId === API.id ? ready({ project: API, issues: [issue(70)] }) : ready())

test('opening loads the issues and board fields once, issues first', async () => {
  const board = held<BoardFields>()
  const panel = openStore({ 'boardFields.load': () => board.promise })
  await settle()
  assert.deepEqual(numbers(panel), [3, 2, 1])
  assert.deepEqual(panel.store.state.board.fields, [])
  board.resolve(BOARD)
  await settle()
  assert.deepEqual(panel.store.state.board, BOARD)
  assert.equal(count(panel, 'issues.load') + count(panel, 'boardFields.load'), 2)
  panel.stop()
})

test('a failed board query leaves the list and its fields as they are', async () => {
  const panel = openStore()
  await settle()
  panel.answers['boardFields.load'] = () => Promise.reject(new Error('no scope'))
  await panel.store.load()
  await settle()
  assert.deepEqual(panel.store.state.board, BOARD)
  assert.equal(panel.store.state.error, null)
  panel.stop()
})

test('a project switch without a workspace event shows the new project, and a late board answer never crosses over', async () => {
  let active: ProjectRef = WEB
  const old = held<BoardFields>()
  const panel = openStore({
    'project.active': () => ({ project: active, sessions: {}, open: [], bots: [] }),
    'issues.load': forProject,
    'boardFields.load': ({ repo }: { repo: string }) => (repo === WEB.repo ? old.promise : { fields: [], states: [], values: {} })
  })
  await settle()
  active = API
  await panel.store.check()
  await settle()
  old.resolve(BOARD)
  await settle()
  assert.deepEqual(numbers(panel), [70])
  assert.deepEqual(panel.store.state.board.fields, [])
  panel.stop()
})

test('a failed project lookup hides the list, and an answered error keeps it', async () => {
  const panel = openStore()
  await settle()
  panel.answers['issues.load'] = () => ({ kind: 'error', message: 'gh is not signed in.' })
  await panel.store.load()
  assert.deepEqual([numbers(panel), panel.store.state.error], [[3, 2, 1], 'gh is not signed in.'])
  panel.answers['issues.load'] = () => new Promise(() => {})
  panel.answers['project.active'] = () => ({ project: API, sessions: {}, open: [], bots: [] })
  void panel.store.load()
  await settle()
  assert.deepEqual([panel.store.state.project, panel.store.state.error], [API, null], 'the error was about the other project')
  panel.answers['project.active'] = () => Promise.reject(new Error('orca is gone'))
  await panel.store.load()
  assert.deepEqual([panel.store.state.list, panel.store.state.project, panel.store.state.error], [null, null, 'Could not load the issues.'])
  panel.stop()
})

test('a check picks up a renamed session, and one that ends after closing starts nothing', async () => {
  const panel = openStore()
  await settle()
  panel.answers['project.active'] = () => ({ project: WEB, sessions: { 2: SESSION }, open: [], bots: [] })
  await panel.store.check()
  assert.equal(panel.store.state.list?.kind === 'ready' && panel.store.state.list.sessions[2]?.name, 'issue-2')
  const late = held<unknown>()
  panel.answers['project.active'] = () => late.promise
  const checking = panel.store.check()
  panel.stop()
  late.resolve({ project: API, sessions: {}, open: [], bots: [] })
  await checking
  assert.equal(count(panel, 'issues.load'), 1)
})

test('Start saves a template edit first, sends one request and opens the new session', async () => {
  let started = false
  const panel = openStore({
    'issues.load': () => ready({ sessions: started ? { 1: SESSION } : {} }),
    'issue.start': () => {
      started = true
      return null
    }
  })
  await settle()
  panel.store.editTemplate('Do {{issue_url}}')
  await Promise.all([panel.store.start(ISSUES[2]!), panel.store.start(ISSUES[2]!)])
  const order = panel.calls.map(([name]) => name).filter((name) => name === 'storage.set' || name === 'issue.start')
  assert.deepEqual(order, ['storage.set', 'issue.start'])
  assert.deepEqual(panel.calls.find(([name]) => name === 'issue.start')?.[1], { projectId: WEB.id, repo: WEB.repo, issue: ISSUES[2] })
  assert.ok(panel.store.state.open.has(1))
  panel.stop()
})

test('a Start that fails is reported only when no session shows for it', async () => {
  const panel = openStore({ 'issue.start': () => Promise.reject(new Error('timed out')) })
  await settle()
  await panel.store.start(ISSUES[1]!)
  assert.match(panel.store.state.startErrors[startKey(WEB, ISSUES[1]!)] ?? '', /Check Orca worktrees/)
  panel.answers['project.active'] = () => ({ project: WEB, sessions: { 2: SESSION }, open: [], bots: [] })
  await panel.store.check()
  assert.deepEqual(panel.store.state.startErrors, {}, 'its session showed later')
  panel.answers['issues.load'] = () => ready({ sessions: { 2: SESSION } })
  await panel.store.start(ISSUES[1]!)
  assert.deepEqual(panel.store.state.startErrors, {})
  panel.stop()
})

test('a template edit is kept for its own project, saved on closing, and wins over a slower read', async () => {
  const panel = openStore({}, undefined, new Map([['templates', { default: 'All {{repo}}', projects: [{ repo: 'ACME/api', name: 'API', template: 'Api' }] }]]))
  await settle()
  assert.deepEqual([templateOf(panel.store.state.templates, WEB), templateOf(panel.store.state.templates, API)], ['All {{repo}}', 'Api'])
  panel.store.editTemplate('Web')
  panel.stop()
  await settle()
  assert.deepEqual(panel.stored.get('templates'), { default: 'All {{repo}}', projects: [{ repo: 'ACME/api', name: 'API', template: 'Api' }, { repo: WEB.repo, name: 'Web', template: 'Web' }] })
})

test('a picked project stays through checks and events until the focused project changes', async () => {
  let active: ProjectRef | null = WEB
  const panel = openStore({ 'project.active': () => ({ project: active, sessions: {}, open: [], bots: [] }), 'issues.load': forProject })
  await settle()
  panel.store.pickProject(API.id)
  await settle()
  await panel.store.check()
  panel.emit()
  await settle()
  assert.deepEqual(numbers(panel), [70])
  active = null
  await panel.store.check()
  await settle()
  assert.equal(numbers(panel), 'no-project')
  panel.stop()
})

test('running a command or opening a session of another project keeps the selected one, and moving there in Orca does not', async () => {
  let active: ProjectRef | null = WEB
  const panel = openStore({
    'project.active': () => ({ project: active, sessions: {}, open: [], bots: [] }),
    'issues.load': forProject,
    'workflow.start': () => ((active = API), null),
    'workflow.show': () => ((active = API), null),
    'session.focus': () => ((active = null), null)
  })
  const { store } = panel
  const looks = async () => {
    await store.check()
    panel.emit()
    await settle()
    return numbers(panel)
  }
  await settle()
  await store.workflows.start('x', async () => {})
  assert.deepEqual(await looks(), [3, 2, 1])
  await store.openSession('w', 'k')
  assert.deepEqual(await looks(), [3, 2, 1])
  await store.workflows.show('x')
  assert.deepEqual(await looks(), [3, 2, 1])
  active = WEB
  assert.deepEqual(await looks(), [3, 2, 1])
  panel.answers['session.focus'] = () => {
    active = API
    panel.answers['project.active'] = () => {
      panel.answers['project.active'] = () => ({ project: active, sessions: {}, open: [], bots: [] })
      throw new Error('busy')
    }
    return null
  }
  await store.openSession('w', 'k')
  await settle()
  assert.deepEqual(await looks(), [3, 2, 1], 'also when the lookup after it fails')
  active = null
  assert.equal(await looks(), 'no-project', 'moved by the person')
  panel.stop()
})

test('a pick, the filters of each project and the first issues survive reopening', async () => {
  const many = Array.from({ length: CACHED_ISSUES + 20 }, (_, i) => issue(1000 - i))
  const answers = { 'issues.load': (input: { projectId: string }) => (input.projectId === API.id ? ready({ project: API, issues: many }) : ready()) }
  const first = openStore(answers)
  await settle()
  first.store.toggleFilter('labels', '=ui')
  first.store.pickProject(API.id)
  await settle()
  assert.deepEqual(filtersOf(first.store.state).labels, [])
  first.stop()

  const hold = held<IssueList>()
  const second = openStore({ ...answers, 'issues.load': () => hold.promise }, first.kept)
  const { list } = second.store.state
  assert.ok(list?.kind === 'ready' && list.partial && list.issues.length === CACHED_ISSUES, 'the kept list shows before any answer')
  await settle()
  assert.equal(second.store.state.project?.id, API.id)
  second.stop()

  const third = openStore({ ...answers, 'project.active': () => ({ project: null, sessions: {}, open: [], bots: [] }) }, first.kept)
  await settle()
  assert.equal(numbers(third), 'no-project', 'the pick gives way once the focused project changed')
  third.store.pickProject(WEB.id)
  await settle()
  assert.deepEqual(filtersOf(third.store.state).labels, ['=ui'])
  third.stop()
})

test('a template edit the page closed on is saved at the next opening', async () => {
  const first = openStore()
  await settle()
  first.store.editTemplate('Half saved')
  // The page can go before the save is sent.
  const kept = new Map(first.kept)
  first.stop()
  const second = openStore({}, kept)
  await settle()
  assert.equal(templateOf(second.store.state.templates, WEB), 'Half saved')
  second.stop()
  await settle()
  assert.equal((second.stored.get('templates') as { projects: { template: string }[] }).projects[0]?.template, 'Half saved')
  assert.equal(kept.get('unsavedTemplates'), null)
})

test('an edit made before the templates could be read is saved over them, never over the defaults', async () => {
  const all = { default: 'All {{repo}}', projects: [{ repo: API.repo, name: 'API', template: 'Api' }] }
  const stored = new Map<string, unknown>([['templates', all]])
  const get = stored.get.bind(stored)
  let reads = 0
  stored.get = (key) => {
    if (++reads === 1) {
      throw new Error('storage is busy')
    }
    return get(key)
  }
  const panel = openStore({}, undefined, stored)
  await settle()
  panel.store.editTemplate('Web')
  panel.stop()
  await settle()
  assert.deepEqual(get('templates'), { ...all, projects: [...all.projects, { repo: WEB.repo, name: 'Web', template: 'Web' }] })
})

test('Start saves again an edit whose save failed', async () => {
  const stored = new Map<string, unknown>()
  const set = stored.set.bind(stored)
  const panel = openStore({}, undefined, stored)
  await settle()
  stored.set = () => {
    throw new Error('storage is busy')
  }
  panel.store.set({ popover: 'prompt' })
  panel.store.editTemplate('Web')
  panel.store.set({ popover: null })
  await settle()
  assert.equal(panel.store.state.error, 'Could not save the prompt template.')
  stored.set = set
  await panel.store.start(ISSUES[1]!)
  assert.equal((stored.get('templates') as { projects: { template: string }[] }).projects[0]?.template, 'Web')
  assert.equal(count(panel, 'issue.start'), 1)
  panel.stop()
})

test('Start on a picked project starts it there', async () => {
  const panel = openStore({ 'issues.load': forProject })
  await settle()
  panel.store.pickProject(API.id)
  await settle()
  await panel.store.start(issue(70))
  assert.deepEqual(panel.calls.find(([name]) => name === 'issue.start')?.[1], { projectId: API.id, repo: API.repo, issue: issue(70) })
  assert.deepEqual(numbers(panel), [70])
  panel.stop()
})

test('a project picked before the first lookup answers survives reopening', async () => {
  const lookup = held<unknown>()
  const first = openStore({ 'project.active': () => lookup.promise, 'issues.load': forProject })
  await settle()
  first.store.pickProject(API.id)
  first.stop()
  const second = openStore({ 'issues.load': forProject }, first.kept)
  await settle()
  assert.deepEqual(numbers(second), [70])
  second.stop()
})

test('board fields still land while another refresh of the project is under way', async () => {
  const board = held<BoardFields>()
  const panel = openStore({ 'boardFields.load': () => board.promise })
  await settle()
  panel.answers['issues.load'] = () => new Promise(() => {})
  panel.answers['boardFields.load'] = () => new Promise(() => {})
  void panel.store.load()
  await settle()
  board.resolve(BOARD)
  await settle()
  assert.deepEqual(panel.store.state.board, BOARD)
  panel.stop()
})

test('fields, their colours, and the search with the filters change as one step each', async () => {
  const { store, stop } = openStore()
  await settle()
  stop()
  store.set({ toneOf: 'Size' })
  store.setTone('Size', 'green')
  assert.deepEqual([store.state.toneOf, store.state.saved.tones], [null, { Size: 'green' }])
  store.set({ toneOf: 'Size' })
  store.toggleField('Size')
  assert.deepEqual([store.state.toneOf, store.state.saved.fields.includes('Size')], [null, false])
  store.set({ search: 'guide' })
  store.toggleFilter('type', '=Task')
  store.clearSearchAndFilters()
  assert.deepEqual([store.state.search, filtersOf(store.state).type], ['', []])
})

test('the bug report carries the version when it is known', () => {
  assert.match(bugReportUrl('1.2.3-beta+4'), /bug_report\.yml&version=1\.2\.3-beta%2B4$/)
  assert.match(bugReportUrl(null), /bug_report\.yml$/)
})

test('open sessions refresh on each check in any project, stay known for the next opening, and a failed open says so', async () => {
  const panel = openStore({ 'project.active': () => ({ project: null, sessions: {}, open: [openSession('a')], bots: [] }) })
  await settle()
  const { store } = panel
  assert.deepEqual(store.state.saved.sessions?.map((s) => s.key), ['a'])
  panel.answers['project.active'] = () => ({ project: null, sessions: {}, open: [openSession('a'), openSession('b')], bots: [] })
  await store.check()
  assert.deepEqual(store.state.saved.sessions?.map((s) => s.key), ['a', 'b'])
  await store.openSession('folder:1', 'b')
  assert.deepEqual(panel.calls.find(([name]) => name === 'session.focus')?.[1], { worktreeId: 'folder:1', key: 'b' })
  panel.answers['session.focus'] = () => Promise.reject(new Error('gone'))
  await store.openSession('folder:1', 'b')
  assert.equal(store.state.sessionError, 'Could not open the session.')
  panel.stop()
  const next = openStore({ 'project.active': () => new Promise(() => {}) }, panel.kept)
  assert.equal(next.store.state.saved.sessions?.length, 2)
  next.stop()
})

test('a bot shows its own picture, asked for once per version and kept for the next opening', async () => {
  const bot = (picture: string | null) => ({ worktreeId: 'folder:1', name: 'Helper', picture })
  const seen = (picture: string | null) => () => ({ project: null, sessions: {}, open: [], bots: [bot(picture), { worktreeId: 'folder:2', name: 'Plain', picture: null }] })
  const panel = openStore({ 'project.active': seen('v1'), 'bot.picture': () => 'url-1' })
  await settle()
  const { store, answers, calls } = panel
  const asked = () => calls.filter(([name]) => name === 'bot.picture').length
  const look = async (picture: string | null) => {
    answers['project.active'] = seen(picture)
    await store.check()
    await settle()
  }
  try {
    await look('v1')
    assert.deepEqual(store.state.saved.botPictures, { 'folder:1': { version: 'v1', src: 'small url-1' } })
    assert.equal(asked(), 1)
    // One that cannot be read leaves the last one, and is not asked for on every check.
    answers['bot.picture'] = () => Promise.reject(new Error('gone'))
    await look('v2')
    await look('v2')
    assert.equal(asked(), 2)
    assert.equal(store.state.saved.botPictures['folder:1']?.version, 'v1')
    answers['bot.picture'] = () => 'url-3'
    await look('v3')
    assert.equal(store.state.saved.botPictures['folder:1']?.src, 'small url-3')
    const next = openStore({ 'project.active': () => new Promise(() => {}) }, panel.kept)
    next.stop()
    assert.equal(next.store.state.saved.botPictures['folder:1']?.src, 'small url-3')
    await look(null)
    assert.deepEqual(store.state.saved.botPictures, {})
  } finally {
    panel.stop()
  }
})

test('a session takes its new name at once, keeps it while Orca still answers with the old one, and gives it up when Orca refuses', async () => {
  const answer = held<null>()
  const panel = openStore({ 'project.active': () => ({ project: WEB, sessions: {}, open: [openSession('t:a', { title: 'Plan' })], bots: [] }), 'session.rename': () => answer.promise })
  await settle()
  const { store } = panel
  const title = () => store.state.saved.sessions?.[0]?.title
  const rename = (name: string) => {
    store.startRename('sessions:t:a')
    store.set({ renaming: { row: 'sessions:t:a', name } })
    return store.saveRename()
  }
  await rename('  ')
  await rename(' Plan ')
  assert.equal(count(panel, 'session.rename'), 0)
  const renamed = rename(' The  plan ')
  await store.check()
  assert.equal(title(), 'The plan')
  assert.equal(store.state.renaming, null)
  assert.deepEqual(panel.calls.find(([name]) => name === 'session.rename')?.[1], { worktreeId: 'web::/w/main', key: 't:a', name: 'The plan' })
  answer.resolve(null)
  await renamed
  panel.answers['session.rename'] = () => Promise.reject(new Error('no'))
  await rename('Other')
  assert.equal(title(), 'The plan')
  assert.equal(store.state.sessionError, 'Could not rename the session.')
  panel.stop()
})

test('a new session starts where the person is, keeps its message when it fails, and clears it when it starts', async () => {
  const choices = {
    projects: [{ id: API.id, name: 'API', workspaces: [{ id: 'a', name: 'main' }] }, { id: WEB.id, name: 'Web', workspaces: [{ id: 'w', name: 'main' }, { id: 'w2', name: 'fix' }] }, { id: 'notes', name: 'Notes', folder: true, workspaces: [{ id: 'n', name: 'Notes' }] }],
    agents: [{ id: 'claude', name: 'Claude' }, { id: 'codex', name: 'Codex' }],
    workspaceId: 'w2',
    agent: 'claude'
  }
  const panel = openStore({ 'session.choices': () => choices, 'session.start': () => Promise.reject(new Error('no')) })
  await settle()
  const { newSession } = panel.store
  const { state } = newSession
  await newSession.load()
  assert.deepEqual([state.projectId, state.workspaceId, state.agent], [WEB.id, 'w2', 'claude'])
  newSession.set({ list: 'project' })
  newSession.pick(API.id)
  assert.equal(state.list, null)
  assert.equal(state.workspaceId, 'a')
  // In a workspace of no project, such as a bot's, the project the panel shows is chosen.
  choices.workspaceId = 'folder:1'
  await newSession.load()
  assert.deepEqual([state.projectId, state.workspaceId], [WEB.id, 'w'])
  newSession.set({ prompt: 'Fix it' })
  assert.equal(await newSession.start(), false)
  assert.equal(state.prompt, 'Fix it')
  assert.match(state.error ?? '', /Check Orca/)
  assert.equal(panel.store.state.popover, null)
  assert.equal(panel.store.state.sessionError, state.error, 'the form is closed, so the panel says it')
  panel.answers['session.start'] = () => null
  assert.equal(await newSession.start(), true)
  assert.deepEqual([state.prompt, state.error, panel.store.state.sessionError], ['', null, null])
  assert.deepEqual(panel.calls.filter(([name]) => name === 'session.start').at(-1)?.[1], { target: { workspaceId: 'w' }, agent: 'claude', surface: 'chat', prompt: 'Fix it' })
  // What is typed while a start runs is for the next one.
  newSession.set({ prompt: 'First' })
  const starting = newSession.start()
  newSession.set({ prompt: 'Second' })
  assert.equal(await starting, true)
  assert.equal(state.prompt, 'Second')
  // A form closed and opened again takes only the later answer.
  const slow = held<typeof choices>()
  const again = newSession.load()
  panel.answers['session.choices'] = () => slow.promise
  const latest = newSession.load()
  await again
  assert.equal(state.loading, true)
  slow.resolve(choices)
  await latest
  assert.equal(state.loading, false)
  // A new branch needs a name.
  newSession.set({ list: 'workspace' })
  newSession.pick(NEW_BRANCH)
  assert.equal(await newSession.start(), false)
  newSession.set({ branch: 'fix/links' })
  assert.equal(await newSession.start(), true)
  assert.deepEqual((panel.calls.filter(([name]) => name === 'session.start').at(-1)?.[1] as { target: object }).target, { projectId: WEB.id, branch: 'fix/links' })
  // A folder without Git cannot have one.
  newSession.set({ list: 'project' })
  newSession.pick('notes')
  assert.equal(state.workspaceId, 'n')
  // An open list closes with the form.
  panel.store.set({ popover: 'new-session' })
  newSession.set({ list: 'agent' })
  panel.store.set({ popover: null })
  assert.equal(state.list, null)
  panel.stop()
})

test('a new session goes to the end of the list, and the others keep their places, through a restart of Orca too', async () => {
  const answer = (keys: string[]) => () => ({ project: null, sessions: {}, open: keys.map((key) => openSession(key)), bots: [] })
  const first = openStore({ 'project.active': answer(['a', 'c']) })
  await settle()
  const keys = () => first.store.state.saved.sessions?.map((s) => s.key)
  first.answers['project.active'] = answer(['a', 'b', 'c'])
  await first.store.check()
  assert.deepEqual(keys(), ['a', 'c', 'b'])
  first.answers['project.active'] = answer([])
  await first.store.check()
  first.stop()
  const next = openStore({ 'project.active': answer(['a', 'aa', 'b', 'c']) }, first.kept)
  await settle()
  next.stop()
  assert.deepEqual(next.store.state.saved.sessions?.map((s) => s.key), ['a', 'c', 'b', 'aa'])
  // However many come and go, one that stays open is not forgotten.
  const passing = Array.from({ length: 300 }, (_, i) => `passing-${i}`)
  next.answers['project.active'] = answer(['a', 'c', ...passing])
  await next.store.check()
  next.answers['project.active'] = answer(['c', 'a', 'last'])
  await next.store.check()
  assert.deepEqual(next.store.state.saved.sessions?.map((s) => s.key), ['a', 'c', 'last'])
})
