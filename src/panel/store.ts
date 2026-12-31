// The issues side of the panel's state: which project shows, its issues, board fields, sessions and prompt
// template, and how the list is viewed. The page only draws this state and calls these functions, so the
// tests drive it without a page.
import type { OrcaFrameApi } from 'orca/frame'
import { isFeedback, type FeedbackType } from '../feedback-forms'
import { NO_BOARDS } from '../issues'
import { TEMPLATES_KEY, type BoardFields, type Bot, type Issue, type IssueList, type OpenSession, type ProjectRef, type Templates } from '../protocol'
import { feedbackStore, type FeedbackState } from './feedback-store'
import { noFilters, type FilterKey, type Filters, type GroupKey, type SortKey } from './list'
import { newSessionStore, type NewSessionState } from './new-session-store'
import { moved } from './reorder'
import { starStore, type StarState } from './star'
import { sameRepo, templateStore } from './template-store'
import { workflowStore, type WorkflowState } from './workflow-store'
import type { Tone } from '../tones'

// Issues shown at first and added by each "Show more": the filters always run over every loaded issue.
export const ISSUES_PER_PAGE = 100
// Issues kept per project between openings: enough for the first screen while the full list loads.
export const CACHED_ISSUES = 100
// Orca sends `workspace.changed` only when the branch, name or terminals differ, so switching between
// two `main` workspaces sends nothing. The selected project is checked on this interval too.
const CHECK_INTERVAL_MS = 2000

/** The display fields that are not a board's own; the `*` keeps a board field named Labels apart. */
export const LABELS_FIELD = '*labels'
export const AGENT_FIELD = '*agent'
/** `auto` colours each label by its own name. */
export type FieldTone = Tone | 'auto'

export type Theme = 'light' | 'dark'
/** The sections of the panel that open and close, from the top. */
export type Section = 'favourites' | 'bots' | 'sessions' | 'all' | 'workflows'
/** `command:` and a command's id is its form, and `command:` alone the form of a new one. */
export type Popover = 'project' | 'new-session' | 'prompt' | 'filter' | 'view' | 'star' | FeedbackType | `command:${string}` | `session:${string}` | null
/** The row whose menu is open: the section it is in and the session's key, as `<section>:<key>`. */
export const menuRow = (popover: Popover): string | null => (popover?.startsWith('session:') ? popover.slice('session:'.length) : null)
/** The command whose form is open, by id, or '' for a new one. */
export const editingCommand = (popover: Popover): string | null => (popover?.startsWith('command:') ? popover.slice('command:'.length) : null)
type ReadyIssueList = Extract<IssueList, { kind: 'ready' }>
type CachedList = { list: ReadyIssueList; boards: BoardFields }

/** Small copies of pictures by what they belong to, with the version each was made from. */
type Pictures = Record<string, { version: string; src: string }>
/** What the panel keeps between openings: Orca closes its page whenever another sidebar tab shows. */
export type Saved = {
  /** The theme picked in the panel; null follows Orca's. */
  theme: Theme | null
  /** The sections that are open; any number can be. */
  openSections: Section[]
  /** The command, bug report or feature request form that is open, which opens again with the panel. */
  form: Popover
  group: GroupKey
  sort: SortKey
  fields: string[]
  tones: Record<string, FieldTone>
  collapsed: string[]
  /** Every open session as last seen, a bot's too, so the Sessions and Bots sections open on it; null until first known. */
  sessions: OpenSession[] | null
  /** The keys of the sessions in the order they show: as first seen, or as the person moved them. One that closed keeps its place, as all of them go and come back when Orca restarts. */
  sessionOrder: string[]
  bots: Bot[] | null
  /** Each bot's picture made small, by workspace, with the version it was made from. */
  botPictures: Pictures
  /** The pictures projects have as their icon in Orca, by project id. */
  projectPictures: Pictures
  /** The favourite sessions by key and bots by workspace, in the order they show: as added, or as the person moved them. One that closed keeps its place, as it can come back. */
  favourites: string[]
  /** Each project's own filters, by project id: one project's labels mean nothing in another. */
  filters: Record<string, Filters>
  projects: ProjectRef[]
  lastProjectId: string | null
  /**
   * The project picked in the dropdown and the focused workspace's project when last seen with it: the
   * pick is shown instead of the focused project until the focused project changes. An absent activeId
   * means the first workspace lookup has not answered; null confirms no GitHub project.
   */
  pick: { project: ProjectRef; activeId?: string | null } | null
}
const SESSIONS_REMEMBERED = 300
/** The size of the pictures kept: twice the largest one shows at, a bot's, for sharp screens. */
export const THUMBNAIL_PX = 64
const SAVED_KEY = 'view'
const CACHE_KEY = 'issueLists'
const defaults = (): Saved => ({
  theme: null,
  openSections: ['favourites', 'bots', 'sessions', 'all'],
  group: 'status',
  sort: 'size',
  fields: [LABELS_FIELD, 'Size'],
  tones: {},
  collapsed: [],
  sessions: null,
  sessionOrder: [],
  bots: null,
  botPictures: {},
  projectPictures: {},
  form: null,
  favourites: [],
  filters: {},
  projects: [],
  lastProjectId: null,
  pick: null
})

export type State = {
  saved: Saved
  /** The issue groups just closed, whose rows still show while they slide away. */
  closingGroups: Set<string>
  /** The sections just closed, the same way. */
  closingSections: Set<Section>
  orcaTheme: Theme
  /** The project the shown list and board fields belong to, once known. */
  project: ProjectRef | null
  list: IssueList | null
  /** The project's GitHub board fields: they fill in after the issues and never block them. */
  board: BoardFields
  error: string | null
  sessionError: string | null
  templates: Templates
  search: string
  /** The issues whose details are open. */
  open: Set<number>
  limit: number
  popover: Popover
  /** The row whose session is being renamed, as `menuRow` names it, and the name typed so far. */
  renaming: { row: string; name: string } | null
  /** The display field whose colours show in the View popover. */
  toneOf: string | null
  /** The filters that list every value they have, however many. */
  allOptions: Set<FilterKey>
  /** By project and issue number, so another project's issue of the same number is unaffected. */
  starting: Record<string, boolean>
  startErrors: Record<string, string>
  workflows: WorkflowState
  newSession: NewSessionState
  feedback: FeedbackState
  star: StarState
}

/** Values kept between openings, as JSON by key. */
export type LocalStore = { get(key: string): unknown; set(key: string, value: unknown): void }
export type Deps = { orca: Pick<OrcaFrameApi, 'plugin' | 'storage' | 'on'>; local: LocalStore; changed: () => void; /** Makes a picture small enough to keep. */ thumbnail: (url: string) => Promise<string> }

export const startKey = (project: ProjectRef, issue: Pick<Issue, 'number'>): string => `${project.id}#${issue.number}`
export const filtersOf = (state: State): Filters => ({ ...noFilters(), ...(state.project ? state.saved.filters[state.project.id] : {}) })
/** The projects whose issues can show, in Orca's order. */
export function issueProjects({ saved, project }: State): ProjectRef[] {
  return project && !saved.projects.some((p) => p.id === project.id) ? [...saved.projects, project] : saved.projects
}
export const themeOf = (state: State): Theme => state.saved.theme ?? state.orcaTheme

/** The project's own template, else the default every project starts from. */
export function templateOf(templates: Templates, project: ProjectRef): string {
  return templates.projects.find((p) => sameRepo(p.repo, project.repo))?.template ?? templates.default
}

/** The cache entry of a project: its first issues and their board values, to keep the cache small. */
export function cacheEntry(list: ReadyIssueList, board: BoardFields): CachedList {
  const issues = list.issues.slice(0, CACHED_ISSUES)
  const values = Object.fromEntries(issues.flatMap((i) => (board.values[i.number] ? [[i.number, board.values[i.number]!]] : [])))
  return { list: { ...list, issues, partial: Boolean(list.partial) || list.issues.length > issues.length }, boards: { ...board, values } }
}

/** What the last opening kept. An earlier version had the bots in a tab of the sessions section: they open as that did. */
function savedView(local: LocalStore): Saved {
  const { sessionsTab, ...kept } = (local.get(SAVED_KEY) ?? {}) as Partial<Saved> & { sessionsTab?: string }
  const saved: Saved = { ...defaults(), ...kept }
  return sessionsTab && saved.openSections.includes('sessions') ? { ...saved, openSections: [...saved.openSections, 'bots'] } : saved
}

export type Store = ReturnType<typeof createStore>

export function createStore({ orca, local, changed, thumbnail }: Deps) {
  const saved = savedView(local)
  const cache = (local.get(CACHE_KEY) ?? {}) as Record<string, CachedList>
  const persist = () => local.set(SAVED_KEY, saved)
  const workflows = workflowStore({ orca, local, keepProject, changed, formDone })
  const newSession = newSessionStore({ orca, changed, keepProject, shownProject: () => state.project?.id, report: (problem) => set({ sessionError: state.popover === 'new-session' ? null : problem }) })
  const feedback = feedbackStore({ orca, local, changed, posted: (type) => saved.form === type && update({ form: null }) })
  const star = starStore({ orca, changed })
  const saveFailed = (): void => {
    state.error = 'Could not save the prompt template.'
    changed()
  }
  const templates = templateStore({
    orca,
    local,
    show: (next) => {
      state.templates = next
      changed()
    },
    failed: saveFailed
  })
  const state: State = {
    saved,
    closingGroups: new Set(),
    closingSections: new Set(),
    orcaTheme: 'dark',
    project: null,
    list: null,
    board: NO_BOARDS,
    error: null,
    sessionError: null,
    templates: templates.initial,
    search: '',
    open: new Set(),
    limit: ISSUES_PER_PAGE,
    popover: workflows.state.draft || isFeedback(saved.form) ? saved.form : null,
    renaming: null,
    toneOf: null,
    allOptions: new Set(),
    starting: {},
    startErrors: {},
    workflows: workflows.state,
    newSession: newSession.state,
    feedback: feedback.state,
    star: star.state
  }

  let disposed = false
  let loadSeq = 0
  // Board answers can land out of order: an older one never replaces a newer one.
  let boardSeq = 0
  let boardApplied = 0
  // The project the latest load is for (null: none selected, undefined: unknown), and whether a
  // check of the selected project is in flight.
  let loadedProjectId: string | null | undefined
  let checking = false
  // The focused workspace's project as last seen (null: none, undefined: not yet known). A pick kept from
  // the last opening holds while the focused project is still the one it was made under.
  let activeId = saved.pick?.activeId
  // Requests of the panel's own that bring a workspace to the front.
  let ownMoves = 0

  function remember(project: ProjectRef): void {
    if (state.list?.kind === 'ready' && state.list.project.id === project.id) {
      cache[project.id] = cacheEntry(state.list, state.board)
      local.set(CACHE_KEY, cache)
    }
  }

  /** Shows and keeps the project's list. An issue with a session has started, whatever its Start reported. */
  function showList(project: ProjectRef, list: ReadyIssueList): void {
    state.list = list
    for (const number of Object.keys(list.sessions)) {
      delete state.startErrors[startKey(project, { number: Number(number) })]
    }
    remember(project)
  }

  /** Shows the project's cached list and board fields, unless its list is already shown. */
  function showProject(project: ProjectRef | null): void {
    if (project?.id !== state.project?.id) {
      state.error = null
    }
    state.project = project
    const shown = state.list
    if (project && shown?.kind === 'ready' && shown.project.id === project.id && shown.project.repo === project.repo) {
      return
    }
    state.search = ''
    state.open.clear()
    state.limit = ISSUES_PER_PAGE
    const cached = project ? cache[project.id] : undefined
    const usable = cached && cached.list.project.repo === project?.repo ? cached : null
    state.list = usable?.list ?? null
    state.board = usable?.boards ?? NO_BOARDS
  }

  /** Notes the focused workspace's project; when the person moves to another, the panel follows it and drops a pick. */
  function followActive(active: ProjectRef | null): void {
    const id = active?.id ?? null
    if (id === activeId) {
      return
    }
    if (activeId !== undefined) {
      saved.pick = ownMoves && state.project ? { project: state.project } : null
    }
    activeId = id
    if (saved.pick) {
      saved.pick.activeId = id
    }
    persist()
  }

  /** Keeps the selected project while `request` brings another project's workspace to the front, such as for a command run from here. */
  function keepProject<T>(request: Promise<T>): Promise<T> {
    ++ownMoves
    void request
      .catch(() => {})
      .then(() => orca.plugin.request('project.active', {}, { timeoutMs: 15000 }))
      .then(({ project }) => followActive(project), () => {
        // Where the request went is not known: the next check finds out, and the shown project stays.
        if (state.project) {
          saved.pick = { project: state.project }
          activeId = undefined
        }
      })
      .finally(() => --ownMoves)
    return request
  }

  // The names on their way to Orca, by session: until it has one, its answers still give the old name.
  const names = new Map<string, string>()
  function inOrder(sessions: OpenSession[]): OpenSession[] {
    const places = new Map(saved.sessionOrder.map((key, i) => [key, i]))
    return [...sessions].sort((a, b) => (places.get(a.key) ?? 0) - (places.get(b.key) ?? 0))
  }

  /** Shows the open sessions, new ones last: Orca gives them by project, and does not say when each began. */
  function showSessions({ open: found, bots }: { open: OpenSession[]; bots: Bot[] }): void {
    const added = found.map((s) => s.key).filter((key) => !saved.sessionOrder.includes(key))
    if (added.length) {
      const order = [...saved.sessionOrder, ...added]
      const stillOpen = new Set(found.map((s) => s.key))
      let extra = order.length - SESSIONS_REMEMBERED
      // Only closed ones are forgotten, from the top.
      saved.sessionOrder = order.filter((key) => stillOpen.has(key) || extra-- <= 0)
    }
    const open = inOrder(found).map((s) => (names.has(s.key) ? { ...s, title: names.get(s.key) as string } : s))
    if (JSON.stringify([open, bots]) !== JSON.stringify([saved.sessions, saved.bots])) {
      update({ sessions: open, bots })
    }
    loadIcons()
    // With the size, so that one kept at another size is made again.
    void loadBotPictures(new Map(bots.flatMap(({ worktreeId, picture }) => (picture ? [[worktreeId, `${picture} ${THUMBNAIL_PX}px`] as const] : []))))
  }

  /** Keeps small copies of the pictures the worker has, one asked for at a time, as several can be more than Orca lets one answer hold. */
  function pictureLoader(kind: 'botPictures' | 'projectPictures', ask: (id: string) => Promise<string | null>) {
    let loading = false
    // One that failed is asked for again when it changes or the panel opens again, not on every check.
    const failed = new Set<string>()
    return async (versions: Map<string, string>): Promise<void> => {
      if (loading) {
        return
      }
      loading = true
      const kept = Object.fromEntries(Object.entries(saved[kind]).filter(([id]) => versions.has(id)))
      if (Object.keys(kept).length !== Object.keys(saved[kind]).length) {
        update({ [kind]: kept })
      }
      for (const [id, version] of versions) {
        const attempt = `${id} ${version}`
        if (saved[kind][id]?.version === version || failed.has(attempt)) {
          continue
        }
        // Without an answer, the icon stands in, or the picture it had.
        const src = await ask(id).then((url) => url && thumbnail(url)).catch(() => null)
        if (disposed) {
          break
        }
        if (src) {
          update({ [kind]: { ...saved[kind], [id]: { version, src } } })
        } else {
          failed.add(attempt)
        }
      }
      loading = false
    }
  }
  const loadBotPictures = pictureLoader('botPictures', (worktreeId) => orca.plugin.request('bot.picture', { worktreeId }, { timeoutMs: 15000 }))
  const loadProjectPictures = pictureLoader('projectPictures', (projectId) => orca.plugin.request('project.picture', { projectId }, { timeoutMs: 20000 }))

  /** The pictures of the projects in the dropdowns and of those with an open session, together: any other is dropped. */
  function loadIcons(): void {
    const looks = [...saved.projects, ...(newSession.state.choices?.projects ?? []), ...workflows.state.projects, ...(saved.sessions ?? []).flatMap((s) => s.projectLook ?? [])]
    void loadProjectPictures(new Map(looks.flatMap(({ id, icon }) => (icon?.type === 'picture' ? [[id, icon.version] as const] : []))))
  }

  function showProjects(projects: ProjectRef[]): void {
    update({ projects })
    loadIcons()
  }

  async function load(): Promise<void> {
    const seq = ++loadSeq
    // The shown list, on open the last project's cached one, stays until the project to show is known
    // and is swapped only when that project differs, so neither opening nor a refresh flashes empty.
    let active: ProjectRef | null
    try {
      const answer = await orca.plugin.request('project.active', {}, { timeoutMs: 15000 })
      active = answer.project
      if (seq === loadSeq) {
        showSessions(answer)
      }
    } catch {
      if (seq === loadSeq) {
        // Without the selected project, the shown list may be another project's.
        showProject(null)
        loadedProjectId = undefined
        state.error = 'Could not load the issues.'
        changed()
      }
      return
    }
    if (seq === loadSeq) {
      followActive(active)
      await loadProject(seq, saved.pick?.project ?? active)
    }
  }

  /** Shows the project at once, from its cached list when there is one, then loads its issues and board fields. */
  async function loadProject(seq: number, project: ProjectRef | null): Promise<void> {
    saved.lastProjectId = loadedProjectId = project?.id ?? null
    persist()
    showProject(project)
    if (!project) {
      state.list = { kind: 'no-project' }
      state.error = null
      changed()
      return
    }
    changed()
    void loadBoard(project)
    try {
      const next = await orca.plugin.request('issues.load', { projectId: project.id }, { timeoutMs: 60000 })
      if (seq !== loadSeq) {
        return
      }
      if (next.kind === 'error') {
        state.error = next.message
      } else {
        state.error = null
        if (next.kind === 'ready') {
          showList(project, next)
        } else {
          state.list = next
        }
      }
    } catch {
      if (seq !== loadSeq) {
        return
      }
      state.error = 'Could not load the issues.'
    }
    changed()
  }

  /** Loads again after an error. */
  function retry(): Promise<void> {
    state.error = null
    return load()
  }

  /** Fills in the project's board fields. A slow or failed board query leaves the list as it is. */
  async function loadBoard(project: ProjectRef): Promise<void> {
    const seq = ++boardSeq
    const next = await orca.plugin.request('boardFields.load', { repo: project.repo }, { timeoutMs: 60000 }).catch(() => null)
    if (!next || disposed || seq <= boardApplied || project.id !== state.project?.id || project.repo !== state.project.repo) {
      return
    }
    boardApplied = seq
    state.board = next
    remember(project)
    changed()
  }

  /** Reloads when the project to show is not the one the latest load is for, else refreshes its sessions. */
  async function check(): Promise<void> {
    if (checking) {
      return
    }
    const seq = loadSeq
    checking = true
    try {
      const answer = await orca.plugin.request('project.active', loadedProjectId ? { projectId: loadedProjectId } : {}, { timeoutMs: 15000 })
      if (seq !== loadSeq) {
        return
      }
      showSessions(answer)
      const { project: active, sessions } = answer
      followActive(active)
      const project = saved.pick?.project ?? active
      if ((project?.id ?? null) !== loadedProjectId) {
        void load()
        return
      }
      // Agents rename their sessions as they work, which sends no workspace event.
      if (project && state.list?.kind === 'ready' && state.list.project.id === project.id && JSON.stringify(state.list.sessions) !== JSON.stringify(sessions)) {
        showList(project, { ...state.list, sessions })
        changed()
      }
    } catch {
      // The next check tries again.
    } finally {
      checking = false
    }
  }

  function editTemplate(template: string): void {
    if (state.project) {
      templates.edit(state.project, template)
    }
  }

  async function start(issue: Issue): Promise<void> {
    const project = state.project
    if (!project || state.starting[startKey(project, issue)]) {
      return
    }
    const key = startKey(project, issue)
    state.starting[key] = true
    delete state.startErrors[key]
    changed()
    let failed = false
    try {
      await templates.flush()
      await orca.plugin.request('issue.start', { projectId: project.id, repo: project.repo, issue }, { timeoutMs: 120000 })
    } catch {
      failed = true
    }
    // A create that timed out here can still finish in Orca, so the reloaded list decides what happened:
    // pressing Start again would make a second worktree.
    await load()
    const landed = state.list?.kind === 'ready' && state.list.project.id === project.id && Boolean(state.list.sessions[issue.number])
    if (landed) {
      state.open.add(issue.number)
    } else if (failed) {
      state.startErrors[key] = 'Could not confirm this start. Check Orca worktrees before retrying.'
    }
    delete state.starting[key]
    changed()
  }

  /** Shows a session's worktree and brings the agent's tab to the front. */
  async function openSession(worktreeId: string, key: string): Promise<void> {
    if (state.sessionError) {
      state.sessionError = null
      changed()
    }
    try {
      await keepProject(orca.plugin.request('session.focus', { worktreeId, key }))
    } catch {
      state.sessionError = 'Could not open the session.'
      changed()
    }
  }

  const sessionIn = (row: string): OpenSession | undefined => saved.sessions?.find((s) => s.key === row.slice(row.indexOf(':') + 1))
  /** Makes the session's name in the row a field. */
  function startRename(row: string): void {
    const session = sessionIn(row)
    state.popover = null
    state.renaming = session ? { row, name: session.title } : null
    changed()
  }

  /** Gives the session the typed name, in Orca too. A blank or unchanged one leaves it as it is. */
  async function saveRename(): Promise<void> {
    const { renaming } = state
    const session = renaming && sessionIn(renaming.row)
    const name = renaming?.name.replace(/\s+/g, ' ').trim()
    state.renaming = null
    if (!session || !name || name === session.title) {
      changed()
      return
    }
    const { key, worktreeId, title } = session
    const show = (to: string) => update({ sessions: (saved.sessions ?? []).map((s) => (s.key === key ? { ...s, title: to } : s)) })
    state.sessionError = null
    names.set(key, name)
    show(name)
    try {
      await orca.plugin.request('session.rename', { worktreeId, key, name }, { timeoutMs: 20000 })
    } catch {
      // A later rename of the same session has the say.
      if (names.get(key) === name) {
        state.sessionError = 'Could not rename the session.'
        show(title)
      }
    }
    if (names.get(key) === name) {
      names.delete(key)
    }
  }

  /** Shows the project's issues, until the person moves to another project in Orca. */
  function pickProject(id: string): void {
    state.popover = null
    const project = issueProjects(state).find((p) => p.id === id)
    if (project && id !== state.project?.id) {
      saved.pick = activeId === undefined ? { project } : { project, activeId }
      void loadProject(++loadSeq, project)
    } else {
      update({})
    }
  }

  function setFilters(next: Filters): void {
    if (state.project) {
      saved.filters[state.project.id] = next
      state.limit = ISSUES_PER_PAGE
      update({})
    }
  }

  function clearSearchAndFilters(): void {
    state.search = ''
    setFilters(noFilters())
  }

  /** Picks a filter value, or drops it when picked. */
  function toggleFilter(key: FilterKey, value: string): void {
    const filters = filtersOf(state)
    const picked = filters[key]
    setFilters({ ...filters, [key]: picked.includes(value) ? picked.filter((v) => v !== value) : [...picked, value] })
  }

  /** Lists every value of a filter that has many. */
  function showAllOptions(key: FilterKey): void {
    state.allOptions.add(key)
    changed()
  }

  /** Shows a field on the issues, or hides it. */
  function toggleField(field: string): void {
    const { fields } = saved
    state.toneOf = null
    update({ fields: fields.includes(field) ? fields.filter((f) => f !== field) : [...fields, field] })
  }

  /** Gives a field its colour, and closes its colours. */
  function setTone(field: string, tone: FieldTone): void {
    state.toneOf = null
    update({ tones: { ...saved.tones, [field]: tone } })
  }

  /** Changes what is kept between openings, and redraws. */
  function update(change: Partial<Saved>): void {
    Object.assign(saved, change)
    persist()
    changed()
  }

  /** Closes the form of a command, if it is what shows. */
  function formDone(): void {
    if (editingCommand(state.popover) !== null) {
      state.popover = null
      keepForm()
    }
  }

  /** Orca closes the page when another tab shows, such as to copy an address: an open form comes back with it. */
  function keepForm(): void {
    saved.form = editingCommand(state.popover) === null && !isFeedback(state.popover) ? null : state.popover
    persist()
  }

  /** Changes what lasts only while the panel is open, and redraws. */
  function set(change: Partial<Pick<State, 'search' | 'sessionError' | 'orcaTheme' | 'limit' | 'popover' | 'renaming' | 'toneOf'>>): void {
    if (state.popover === 'prompt' && change.popover !== undefined && change.popover !== 'prompt') {
      void templates.flush().catch(saveFailed)
    }
    const left = editingCommand(state.popover) !== null && change.popover !== undefined && change.popover !== state.popover
    if (isFeedback(state.popover) && change.popover !== undefined) {
      feedback.closed(state.popover)
    }
    Object.assign(state, change)
    if (change.popover !== undefined) {
      newSession.state.list = null
      keepForm()
    }
    if (left) {
      workflows.hide()
    }
    if (change.search !== undefined) {
      state.limit = ISSUES_PER_PAGE
    }
    changed()
  }

  /** Switches between light and dark. Back on Orca's own theme, the panel follows Orca again. */
  function toggleTheme(): void {
    const theme = themeOf(state) === 'dark' ? 'light' : 'dark'
    update({ theme: theme === state.orcaTheme ? null : theme })
  }

  function toggleFavourite(key: string): void {
    const { favourites } = saved
    update({ favourites: favourites.includes(key) ? favourites.filter((k) => k !== key) : [...favourites, key] })
  }

  /** Moves a favourite to a place among all of them, the closed ones that do not show included. */
  function moveFavourite(key: string, to: number): void {
    const favourites = moved(saved.favourites, saved.favourites.indexOf(key), to)
    if (favourites) {
      update({ favourites })
    }
  }

  /** Moves a session to the place of another. */
  function moveSession(key: string, target: string): void {
    const sessionOrder = moved(saved.sessionOrder, saved.sessionOrder.indexOf(key), saved.sessionOrder.indexOf(target))
    if (sessionOrder) {
      saved.sessionOrder = sessionOrder
      update({ sessions: saved.sessions && inOrder(saved.sessions) })
    }
  }

  function toggleOpen(number: number): void {
    if (!state.open.delete(number)) {
      state.open.add(number)
    }
    changed()
  }

  /** Starts loading and watching; returns what stops it. */
  function run(): () => void {
    // Opening shows the last project's cached list at once; the first load swaps it if the project differs.
    const last = saved.lastProjectId ? cache[saved.lastProjectId] : undefined
    if (last) {
      showProject(last.list.project)
    }
    changed()
    const timer = setInterval(() => void check(), CHECK_INTERVAL_MS)
    const subscriptions = [
      // Orca first delivers the current context to each new subscriber, which makes the first load.
      orca.on('workspace.changed', () => void load()),
      orca.storage.onDidChange(({ key }) => {
        if (key === TEMPLATES_KEY) {
          void templates.load().catch(() => {})
        }
      })
    ]
    void templates.load().catch(() => {})
    if (isFeedback(state.popover)) {
      void feedback.load()
    }
    // Without an answer the dropdown keeps the projects from the last opening.
    void orca.plugin.request('projects.list', undefined, { timeoutMs: 15000 }).then(showProjects, () => {})
    const stopWorkflows = workflows.run(() => saved.openSections.includes('workflows'))
    return () => {
      disposed = true
      ++loadSeq
      clearInterval(timer)
      subscriptions.forEach((s) => s.dispose())
      stopWorkflows()
      void templates.flush().catch(() => {})
    }
  }

  return { state, workflows, newSession, feedback, star, run, load, retry, check, start, openSession, startRename, saveRename, pickProject, editTemplate, toggleFilter, setFilters, clearSearchAndFilters, showAllOptions, toggleField, setTone, toggleTheme, toggleFavourite, moveFavourite, moveSession, toggleOpen, update, set }
}
