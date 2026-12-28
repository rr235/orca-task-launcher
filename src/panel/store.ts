// The issues side of the panel's state: which project shows, its issues, board fields, sessions and prompt
// template, and how the list is viewed. The page only draws this state and calls these functions, so the
// tests drive it without a page.
import type { OrcaFrameApi } from 'orca/frame'
import { NO_BOARDS } from '../issues'
import { DEFAULT_TEMPLATES, TEMPLATES_KEY, type BoardFields, type Bot, type Issue, type IssueList, type OpenSession, type ProjectRef, type Templates } from '../protocol'
import { readTemplates } from '../rewrite'
import { noFilters, type FilterKey, type Filters, type GroupKey, type SortKey } from './list'
import { workflowStore, type WorkflowState } from './workflow-store'
import type { Tone } from '../tones'

const NEW_ISSUE = 'https://github.com/rr235/orca-task-launcher/issues/new'
const BUG_FORM = `${NEW_ISSUE}?template=bug_report.yml`
export const FEATURE_FORM = `${NEW_ISSUE}?template=feature_request.yml`

/** The bug report form, with the plugin version filled in when it is known. */
export function bugReportUrl(version: string | null): string {
  return version ? `${BUG_FORM}&version=${encodeURIComponent(version)}` : BUG_FORM
}

const SAVE_DELAY_MS = 600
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
export type Section = 'favourites' | 'all' | 'sessions' | 'workflows'
/** The lists that share the sessions section. */
export type SessionsTab = 'sessions' | 'bots'
/** `color:` and a command's id is the colour picker of that command. */
export type Popover = 'project' | 'prompt' | 'filter' | 'view' | `color:${string}` | null
/** The command whose colour picker is open, by id. */
export const pickingColor = (popover: Popover): string | null => (popover?.startsWith('color:') ? popover.slice('color:'.length) : null)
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
  sessionsTab: SessionsTab
  group: GroupKey
  sort: SortKey
  fields: string[]
  tones: Record<string, FieldTone>
  collapsed: string[]
  /** Every open session as last seen, a bot's too, so the Sessions and Bots tabs open on it; null until first known. */
  sessions: OpenSession[] | null
  bots: Bot[] | null
  /** Each bot's picture made small, by workspace, with the version it was made from. */
  botPictures: Pictures
  /** The pictures projects have as their icon in Orca, by project id. */
  projectPictures: Pictures
  /** The favourite sessions by key and bots by workspace, in the order they were added. One that closed keeps its place, as it can come back. */
  favourites: string[]
  /**
   * What the panel shows when that is not the project whose issues are loaded: '' for all projects, or the
   * id of one without a GitHub repository. `selectedProject` reads it.
   */
  scope: string | null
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
const SAVED_KEY = 'view'
const CACHE_KEY = 'issueLists'
// A template edit not saved yet: Orca can close the page before its save goes out.
const UNSAVED_KEY = 'unsavedTemplates'
const defaults = (): Saved => ({
  theme: null,
  openSections: ['favourites', 'all', 'sessions'],
  sessionsTab: 'sessions',
  group: 'status',
  sort: 'size',
  fields: [LABELS_FIELD, 'Size'],
  tones: {},
  collapsed: [],
  sessions: null,
  bots: null,
  botPictures: {},
  projectPictures: {},
  favourites: [],
  scope: null,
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
  /** The display field whose colours show in the View popover. */
  toneOf: string | null
  /** The filters that list every value they have, however many. */
  allOptions: Set<FilterKey>
  /** By project and issue number, so another project's issue of the same number is unaffected. */
  starting: Record<string, boolean>
  startErrors: Record<string, string>
  /** This run's version from the worker, for the bug report link. */
  version: string | null
  workflows: WorkflowState
}

/** Values kept between openings, as JSON by key. */
export type LocalStore = { get(key: string): unknown; set(key: string, value: unknown): void }
export type Deps = { orca: Pick<OrcaFrameApi, 'plugin' | 'storage' | 'on'>; local: LocalStore; changed: () => void; /** Makes a picture small enough to keep. */ thumbnail: (url: string) => Promise<string> }

export const startKey = (project: ProjectRef, issue: Pick<Issue, 'number'>): string => `${project.id}#${issue.number}`
export const filtersOf = (state: State): Filters => ({ ...noFilters(), ...(state.project ? state.saved.filters[state.project.id] : {}) })
/** The open sessions the Sessions tab lists: all but the bots'. */
export const projectSessions = ({ saved }: State): OpenSession[] => (saved.sessions ?? []).filter((s) => !s.bot)

/** Every project in Orca's order, then what else has an open session, such as a folder outside any project. */
export function panelProjects(state: State): Pick<ProjectRef, 'id' | 'name' | 'color' | 'icon'>[] {
  const sessions = projectSessions(state).map((s) => ({ id: s.projectId, name: s.project, icon: { type: 'symbol', name: 'Folder' } as const }))
  const all = [...state.workflows.projects, ...state.saved.projects, ...(state.project ? [state.project] : []), ...sessions]
  return all.filter(({ id }, i) => all.findIndex((p) => p.id === id) === i)
}

/** The project selected in the dropdown, or null for all of them, as once it is gone from Orca. */
export function selectedProject(state: State): Pick<ProjectRef, 'id' | 'name'> | null {
  const id = state.saved.scope ?? state.project?.id
  return panelProjects(state).find((p) => p.id === id) ?? null
}
/** The selected project when it has no GitHub repository, so no issues to show. */
export const projectWithoutIssues = (state: State): Pick<ProjectRef, 'id' | 'name'> | null => (state.saved.scope ? selectedProject(state) : null)
/** Whether a command's form is open, which takes the place of the sections. */
export const formShown = (state: State): boolean => state.workflows.mode === 'edit'
/** The project whose issues show, when that is not the one selected: the issues are always one project's. */
export const issuesOfAnother = (state: State): ProjectRef | null => (state.project && !projectWithoutIssues(state) && selectedProject(state)?.id !== state.project.id ? state.project : null)
export const themeOf = (state: State): Theme => state.saved.theme ?? state.orcaTheme
const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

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

export type Store = ReturnType<typeof createStore>

export function createStore({ orca, local, changed, thumbnail }: Deps) {
  const saved: Saved = { ...defaults(), ...(local.get(SAVED_KEY) as Partial<Saved> | null) }
  const cache = (local.get(CACHE_KEY) ?? {}) as Record<string, CachedList>
  const unsaved = local.get(UNSAVED_KEY)
  const persist = () => local.set(SAVED_KEY, saved)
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
    templates: unsaved ? readTemplates(unsaved) : DEFAULT_TEMPLATES,
    search: '',
    open: new Set(),
    limit: ISSUES_PER_PAGE,
    popover: null,
    toneOf: null,
    allOptions: new Set(),
    starting: {},
    startErrors: {},
    version: null,
    workflows: undefined as unknown as WorkflowState
  }
  const workflows = workflowStore({
    orca,
    local,
    keepProject,
    changed: () => {
      changed()
      findPictures()
    }
  })
  state.workflows = workflows.state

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

  /** Shows the project's cached list and board fields, unless its list is already shown. */
  function showProject(project: ProjectRef | null): void {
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
    if (activeId !== undefined && id !== activeId) {
      saved.pick = ownMoves && state.project ? { project: state.project } : null
      if (!ownMoves && id && saved.scope) {
        saved.scope = null
      }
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
      .then(({ project }) => followActive(project))
      .catch(() => {})
      .finally(() => --ownMoves)
    return request
  }

  function showSessions({ open, bots }: { open: OpenSession[]; bots: Bot[] }): void {
    if (JSON.stringify([open, bots]) !== JSON.stringify([saved.sessions, saved.bots])) {
      update({ sessions: open, bots })
    }
    void loadBotPictures(new Map(bots.flatMap(({ worktreeId, picture }) => (picture ? [[worktreeId, picture] as const] : []))))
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

  function showProjects(projects: ProjectRef[]): void {
    update({ projects })
    findPictures()
  }

  /** Gets the pictures of every project; the Commands section knows those without a GitHub repository. */
  function findPictures(): void {
    const projects = [...workflows.state.projects, ...saved.projects]
    void loadProjectPictures(new Map(projects.flatMap(({ id, icon }) => (icon?.type === 'picture' ? [[id, icon.version] as const] : []))))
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
        state.list = next
        state.error = null
        remember(project)
      }
    } catch {
      if (seq !== loadSeq) {
        return
      }
      state.error = 'Could not load the issues.'
    }
    changed()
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
        state.list = { ...state.list, sessions }
        remember(project)
        changed()
      }
    } catch {
      // The next check tries again.
    } finally {
      checking = false
    }
  }

  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let saving: Promise<void> = Promise.resolve()
  let pendingSaves = 0

  async function loadTemplates(): Promise<void> {
    const before = state.templates
    const stored = await orca.storage.get(TEMPLATES_KEY)
    // An edit made meanwhile wins over what was stored before it.
    if (!pendingSaves && !saveTimer && state.templates === before) {
      state.templates = readTemplates(stored)
      changed()
    }
  }

  /** Saves a template edit still waiting for its pause, and resolves once every save landed. */
  async function flushTemplates(): Promise<void> {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
      const next = state.templates
      ++pendingSaves
      saving = saving
        .catch(() => {})
        .then(() => orca.storage.set(TEMPLATES_KEY, next))
        .then(() => {
          if (state.templates === next) {
            local.set(UNSAVED_KEY, null)
          }
        })
        .finally(() => --pendingSaves)
    }
    await saving
  }

  function editTemplate(template: string): void {
    const project = state.project
    if (!project) {
      return
    }
    const others = state.templates.projects.filter((p) => !sameRepo(p.repo, project.repo))
    state.templates = { ...state.templates, projects: [...others, { repo: project.repo, name: project.name, template }] }
    local.set(UNSAVED_KEY, state.templates)
    saveSoon()
    changed()
  }

  function saveSoon(): void {
    if (saveTimer) {
      clearTimeout(saveTimer)
    }
    saveTimer = setTimeout(() => {
      void flushTemplates().catch(() => {
        state.error = 'Could not save the prompt template.'
        changed()
      })
    }, SAVE_DELAY_MS)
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
      await flushTemplates()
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

  /** Selects a project, or all with '', which stays until the person moves to another project in Orca. */
  function pickProject(id: string): void {
    state.popover = null
    const project = [...saved.projects, ...(state.project ? [state.project] : [])].find((p) => p.id === id)
    saved.scope = project ? null : id
    if (project && id !== state.project?.id) {
      saved.pick = activeId === undefined ? { project } : { project, activeId }
      state.error = null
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

  /** Picks a filter value, or drops it when picked. */
  function toggleFilter(key: FilterKey, value: string): void {
    const filters = filtersOf(state)
    const picked = filters[key]
    setFilters({ ...filters, [key]: picked.includes(value) ? picked.filter((v) => v !== value) : [...picked, value] })
  }

  /** Changes what is kept between openings, and redraws. */
  function update(change: Partial<Saved>): void {
    Object.assign(saved, change)
    persist()
    changed()
  }

  /** Changes what lasts only while the panel is open, and redraws. */
  function set(change: Partial<Pick<State, 'search' | 'sessionError' | 'orcaTheme' | 'limit' | 'popover' | 'toneOf'>>): void {
    if (state.popover === 'prompt' && change.popover !== undefined && change.popover !== 'prompt') {
      void flushTemplates().catch(() => {})
    }
    Object.assign(state, change)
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
          void loadTemplates()
        }
      })
    ]
    if (unsaved) {
      saveSoon()
    }
    void loadTemplates().catch(() => {})
    // Without an answer the link still opens the form, with the version left for the reporter.
    void orca.plugin.request('plugin.version', undefined, { timeoutMs: 15000 }).then((version) => (state.version = version), () => {})
    // Without an answer the dropdown keeps the projects from the last opening.
    void orca.plugin.request('projects.list', undefined, { timeoutMs: 15000 }).then(showProjects, () => {})
    const stopWorkflows = workflows.run(() => saved.openSections.includes('workflows'))
    return () => {
      disposed = true
      ++loadSeq
      clearInterval(timer)
      subscriptions.forEach((s) => s.dispose())
      stopWorkflows()
      void flushTemplates().catch(() => {})
    }
  }

  return { state, workflows, run, load, check, start, openSession, pickProject, editTemplate, toggleFilter, setFilters, toggleTheme, toggleFavourite, toggleOpen, update, set }
}
