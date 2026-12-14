// The Task Launcher panel: a project dropdown, by default on the focused workspace's project, that
// project's prompt template, which fields each issue card shows, filters, a search, and the project's
// open issues, each with Start. No build step: Orca strips the types and compiles the JSX when it loads.
// Template edits save to the plugin's storage after a pause, where Start and the hook read them.
import {
  atom,
  Box,
  Button,
  Checkbox,
  Code,
  EmptyState,
  Grid,
  env,
  IconButton,
  Image,
  Input,
  Link,
  List,
  ListItem,
  on,
  plugin,
  read,
  Row,
  Select,
  Separator,
  set,
  shell,
  Spinner,
  Stack,
  storage,
  Text,
  Textarea,
  update,
  type JsonValue,
  type OrcaNode,
  type PanelContext,
  type Tone
} from 'orca'
import { agentIcon, agentLabel, NO_BOARDS } from './issues'
import { TEMPLATES_KEY, type AgentSession, type BoardFields, type Issue, type IssueList, type ProjectRef, type Session, type Templates } from './protocol'
import { readTemplates } from './rewrite'

const SAVE_DELAY_MS = 600
// Orca refuses a panel drawn with more than 5,000 elements, and an issue card takes a few dozen, so
// the list shows this many cards at a time while the filters run over every loaded issue.
export const CARDS_PER_PAGE = 100
// The room between the pager above the list and the first issue.
const PAGER_SPACE_PX = 20
// Orca draws a Select of at most 500 options.
export const MAX_OPTIONS = 500
// Issues kept per project in the persisted cache, which Orca caps at 256 KiB for all projects
// together: enough for the first screen while the full list loads.
export const CACHED_ISSUES = 100
// Actual GitHub values are encoded separately from the filter controls.
const ANY = '*any'
const NONE = '*none'
const ME = '*me'

type ReadyIssueList = Extract<IssueList, { kind: 'ready' }>
type CachedList = { list: ReadyIssueList; boards: BoardFields }
type Filters = { status: string; assignee: string; label: string; author: string; milestone: string; type: string }
// Board field colours and the built-in labels colour are separate; older saved settings have neither.
type Display = { labels: boolean; fields: string[]; colors?: Record<string, Tone>; labelColor?: Tone }
type Sections = { template: boolean; display: boolean; filter: boolean }

const NO_FILTERS: Filters = { status: ANY, assignee: ANY, label: ANY, author: ANY, milestone: ANY, type: ANY }

// The last issue list of each project, kept across panel runs: reopening shows the selected project's
// own list at once while a fresh one loads, never another project's. Its board fields come along.
// A list cached by an older version has sessions without `agents` or `branch`: IssueCard allows for them.
const cache = atom<Record<string, CachedList>>('issueLists', {}, { persist: 'plugin' })
// The project the panel last showed: on open, its cached list shows before the worker answers.
const lastProjectId = atom<string | null>('lastProjectId', null, { persist: 'plugin' })
const display = atom<Display>('display', { labels: true, fields: ['Size'] }, { persist: 'plugin' })
// Each project's own filters, by project id: one project's labels and milestones mean nothing in another.
// Filters saved before they were per project applied to every project, so they are dropped.
const filters = atom<Record<string, Filters>>('filters', {}, { persist: 'plugin', version: 3, migrate: () => ({}) })
const filtersOf = (project: ProjectRef): Filters => read(filters)[project.id] ?? NO_FILTERS
const sections = atom<Sections>('sections', { template: true, display: false, filter: false }, { persist: 'plugin' })
// The GitHub-backed Orca projects the dropdown offers, kept so it fills in at once on open.
const projects = atom<ProjectRef[]>('projects', [], { persist: 'plugin' })
// The project the shown list and board fields belong to, once known: the dropdown's value.
const shownProject = atom<ProjectRef | null>(null)
// The project picked in the dropdown and the focused workspace's project when last seen with it: the pick is
// shown instead of the focused project, across reopening too, until the focused project changes.
// An absent activeId means the first workspace lookup has not answered; null confirms no GitHub project.
const pick = atom<{ project: ProjectRef; activeId?: string | null } | null>('pick', null, { persist: 'plugin' })
const picked = (): ProjectRef | null => read(pick)?.project ?? null
const issueList = atom<IssueList | null>(null)
// The search above the issue list, emptied when the project changes.
const search = atom('')
// The page of matching cards shown, from 0: back to the first when the filters, the search or the project change.
const cardPage = atom(0)
// The shown project's GitHub project board fields: they fill in after the issues and never block them.
const boards = atom<BoardFields>(NO_BOARDS)
const panelError = atom<string | null>(null)
const templates = atom<Templates | null>(null)
// The stored templates, which Orca loads before the first render: opening never waits on a storage read.
// Read only; edits save through saveTemplates.
const storedTemplates = atom<JsonValue>(TEMPLATES_KEY, null, { persist: 'storage' })
// Keyed by project and issue number, so another project's issue of the same number is unaffected.
const starting = atom<Record<string, boolean>>({})
const startErrors = atom<Record<string, string>>({})
const startKey = (project: ProjectRef, issue: Issue): string => `${project.id}#${issue.number}`
// This run's version from the worker, never persisted: an update must not show the old one.
const pluginVersion = atom<string | null>(null)

const NEW_ISSUE = 'https://github.com/rr235/orca-task-launcher/issues/new'
const BUG_FORM = `${NEW_ISSUE}?template=bug_report.yml`
const FEATURE_FORM = `${NEW_ISSUE}?template=feature_request.yml`

/** The bug report form, with the plugin version filled in when it is known. */
export function bugReportUrl(version: string | null): string {
  return version ? `${BUG_FORM}&version=${encodeURIComponent(version)}` : BUG_FORM
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
let loadSeq = 0
// Board answers can land out of order: an older one never replaces a newer one.
let boardSeq = 0
let boardApplied = 0
let saving: Promise<void> = Promise.resolve()
let pendingSaves = 0
// The project the latest load is for (null: none selected, undefined: unknown), and whether a
// check of the selected project is in flight.
let loadedProjectId: string | null | undefined
let checking = false
// The focused workspace's project as last seen (null: none, undefined: not yet known).
let activeId: string | null | undefined

// Orca sends `workspace.changed` only when the branch, name or terminals differ, so switching
// between two `main` workspaces sends nothing. While the panel shows, the selected project is
// checked on this interval too.
const CHECK_INTERVAL_MS = 2000

/** Shows the project's cached list and board fields, unless its list is already shown. */
function showProject(project: ProjectRef | null): void {
  set(shownProject, project)
  const shown = read(issueList)
  if (project && shown?.kind === 'ready' && shown.project.id === project.id && shown.project.repo === project.repo) {
    return
  }
  set(cardPage, 0)
  set(search, '')
  const cached = project ? read(cache)[project.id] : undefined
  const usable = Boolean(project && cached?.list.project.repo === project.repo)
  set(issueList, usable ? cached!.list : null)
  set(boards, usable ? cached!.boards : NO_BOARDS)
}

/** The cache entry of a project: its first issues and their board values, to keep the cache small. */
export function cacheEntry(list: ReadyIssueList, board: BoardFields): CachedList {
  const issues = list.issues.slice(0, CACHED_ISSUES)
  const values = Object.fromEntries(issues.flatMap((i) => (board.values[i.number] ? [[i.number, board.values[i.number]!]] : [])))
  const partial = Boolean(list.partial) || list.issues.length > issues.length
  return { list: { ...list, issues, partial }, boards: { ...board, values } }
}

/** Notes the focused workspace's project; when it changes, the panel follows it and drops a dropdown pick. */
function followActive(active: ProjectRef | null): void {
  const id = active?.id ?? null
  if (activeId !== undefined && id !== activeId) {
    set(pick, null)
  }
  activeId = id
  const current = read(pick)
  if (current && current.activeId !== id) {
    set(pick, { ...current, activeId: id })
  }
}

async function loadIssues(): Promise<void> {
  const seq = ++loadSeq
  // The shown list, on open the last project's cached one, stays until the project to show is known
  // and is swapped only when that project differs, so neither opening nor a refresh flashes a spinner.
  let active: ProjectRef | null
  try {
    active = (await plugin.request('project.active', {}, { timeoutMs: 15000 })).project
  } catch {
    if (seq === loadSeq) {
      // Without the selected project, the shown list may be another project's.
      showProject(null)
      loadedProjectId = undefined
      set(panelError, 'Could not load the issues.')
    }
    return
  }
  if (seq !== loadSeq) {
    return
  }
  followActive(active)
  await loadProject(seq, picked() ?? active)
}

/** Shows the project at once, from its cached list when there is one, then loads its issues and board fields. */
async function loadProject(seq: number, project: ProjectRef | null): Promise<void> {
  set(lastProjectId, project?.id ?? null)
  loadedProjectId = project?.id ?? null
  if (!project) {
    showProject(null)
    set(issueList, { kind: 'no-project' })
    set(panelError, null)
    return
  }
  showProject(project)
  void loadBoardFields(project)
  try {
    const next = await plugin.request('issues.load', { projectId: project.id }, { timeoutMs: 60000 })
    if (seq !== loadSeq) {
      return
    }
    if (next.kind === 'error') {
      set(panelError, next.message)
      return
    }
    set(issueList, next)
    set(panelError, null)
    if (next.kind === 'ready') {
      update(cache, (all) => ({ ...all, [next.project.id]: cacheEntry(next, read(boards)) }))
    }
  } catch {
    if (seq === loadSeq) {
      set(panelError, 'Could not load the issues.')
    }
  }
}

/** Shows the project picked in the dropdown, which stays until the focused workspace's project changes. */
function pickProject(id: string): void {
  const project = read(projects).find((p) => p.id === id) ?? (read(shownProject)?.id === id ? read(shownProject) : null)
  if (!project) {
    return
  }
  set(pick, activeId === undefined ? { project } : { project, activeId })
  set(panelError, null)
  void loadProject(++loadSeq, project)
}

/** Reloads when the project to show is not the one the latest load is for, else refreshes its sessions. */
export async function checkActiveProject(): Promise<void> {
  if (checking) {
    return
  }
  const seq = loadSeq
  checking = true
  try {
    const { project: active, sessions } = await plugin.request(
      'project.active',
      loadedProjectId ? { projectId: loadedProjectId } : {},
      { timeoutMs: 15000 }
    )
    if (seq !== loadSeq) {
      return
    }
    followActive(active)
    const project = picked() ?? active
    if ((project?.id ?? null) !== loadedProjectId) {
      void loadIssues()
      return
    }
    // Agents rename their sessions as they work, which sends no workspace event.
    const shown = read(issueList)
    if (project && shown?.kind === 'ready' && shown.project.id === project.id && JSON.stringify(shown.sessions) !== JSON.stringify(sessions)) {
      const next = { ...shown, sessions }
      set(issueList, next)
      update(cache, (all) => ({ ...all, [project.id]: cacheEntry(next, read(boards)) }))
    }
  } catch {
    // The next check tries again.
  } finally {
    checking = false
  }
}

/** Fills in the project's board fields. A slow or failed board query leaves the list as it is. */
async function loadBoardFields(project: ProjectRef): Promise<void> {
  const seq = ++boardSeq
  let next: BoardFields
  try {
    next = await plugin.request('boardFields.load', { repo: project.repo }, { timeoutMs: 60000 })
  } catch {
    return
  }
  const current = read(shownProject)
  if (seq <= boardApplied || project.id !== current?.id || project.repo !== current.repo) {
    return
  }
  boardApplied = seq
  set(boards, next)
  update(cache, (all) => (all[project.id] ? { ...all, [project.id]: cacheEntry(all[project.id]!.list, next) } : all))
}

async function loadTemplates(): Promise<void> {
  if (pendingSaves) {
    return
  }
  const before = read(templates)
  const stored = await storage.get(TEMPLATES_KEY)
  if (!pendingSaves && !saveTimer && read(templates) === before) {
    set(templates, readTemplates(stored))
  }
}

export function setup(ctx: PanelContext): () => void {
  loadedProjectId = undefined
  // A pick kept from the last open holds while the focused project is still the one it was made under.
  activeId = read(pick)?.activeId
  const check = setInterval(() => {
    if (read(ctx.visible)) {
      void checkActiveProject()
    }
  }, CHECK_INTERVAL_MS)
  ctx.subscriptions.push(
    { dispose: () => clearInterval(check) },
    // Orca first delivers the current context to each new subscriber, which makes the first load.
    on('workspace.changed', () => void loadIssues()),
    storage.onDidChange(({ key }) => {
      if (key === TEMPLATES_KEY) {
        void loadTemplates()
      }
    })
  )
  set(templates, readTemplates(read(storedTemplates)))
  // Without an answer the link still opens the form, with the version left for the reporter.
  void plugin.request('plugin.version', undefined, { timeoutMs: 15000 }).then(
    (version) => set(pluginVersion, version),
    () => {}
  )
  // Without an answer the dropdown keeps the projects from the last open, and always the shown one.
  void plugin.request('projects.list', undefined, { timeoutMs: 15000 }).then(
    (list) => set(projects, list),
    () => {}
  )
  // Opening shows the last project's cached list at once; the first load swaps it if the project differs.
  const last = read(lastProjectId)
  const cached = last ? read(cache)[last] : undefined
  if (cached) {
    set(shownProject, cached.list.project)
    set(issueList, cached.list)
    set(boards, cached.boards)
  }
  return () => {
    ++loadSeq
    boardApplied = boardSeq
    set(shownProject, null)
    if (saveTimer) {
      void saveTemplates().catch(() => {})
    }
  }
}

// Rows that show the whole template in the sidebar, where about 48 characters fit on a line.
const CHARS_PER_ROW = 48
const MIN_ROWS = 4
const MAX_ROWS = 24

function rowsFor(text: string): number {
  const rows = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / CHARS_PER_ROW)), 0)
  return Math.min(MAX_ROWS, Math.max(MIN_ROWS, rows + 1))
}

/** The project's own template, else the default every project starts from. */
function templateOf(all: Templates, project: ProjectRef): string {
  return all.projects.find((p) => p.repo.toLowerCase() === project.repo.toLowerCase())?.template ?? all.default
}

function editTemplate(project: ProjectRef, template: string): void {
  update(templates, (all) => {
    if (!all) {
      return all
    }
    const others = all.projects.filter((p) => p.repo.toLowerCase() !== project.repo.toLowerCase())
    return { ...all, projects: [...others, { repo: project.repo, name: project.name, template }] }
  })
  if (saveTimer) {
    clearTimeout(saveTimer)
  }
  saveTimer = setTimeout(() => {
    void saveTemplates().catch(() => set(panelError, 'Could not save the prompt template.'))
  }, SAVE_DELAY_MS)
}

async function saveTemplates(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  const next = read(templates)
  if (next) {
    ++pendingSaves
    saving = saving.catch(() => {}).then(() => storage.set(TEMPLATES_KEY, next))
    try {
      await saving
    } finally {
      --pendingSaves
    }
  }
}

async function start(project: ProjectRef, issue: Issue): Promise<void> {
  const key = startKey(project, issue)
  if (read(starting)[key]) {
    return
  }
  update(starting, (s) => ({ ...s, [key]: true }))
  update(startErrors, ({ [key]: _, ...rest }) => rest)
  let failed = false
  try {
    await saveTemplates()
    await plugin.request('issue.start', { projectId: project.id, repo: project.repo, issue }, { timeoutMs: 120000 })
  } catch {
    failed = true
  }
  // A create that timed out here can still finish in Orca, so the reloaded list decides what happened:
  // pressing Start again would make a second worktree.
  await loadIssues()
  const current = read(issueList)
  const landed = current?.kind === 'ready' && current.project.id === project.id && Boolean(current.sessions[issue.number])
  if (failed && !landed) {
    update(startErrors, (e) => ({ ...e, [key]: 'Could not confirm this start. Check Orca worktrees before retrying.' }))
  }
  update(starting, ({ [key]: _, ...rest }) => rest)
}

function openSession(session: Session, key: string): void {
  void plugin
    .request('session.focus', { worktreeId: session.worktreeId, key })
    .catch(() => set(panelError, 'Could not open the session.'))
}

function setFilter(project: ProjectRef, key: keyof Filters, value: string): void {
  update(filters, (all) => ({ ...all, [project.id]: { ...(all[project.id] ?? NO_FILTERS), [key]: value } }))
  set(cardPage, 0)
}

function setSearch(value: string): void {
  set(search, value)
  set(cardPage, 0)
}

function toggleField(field: string, checked: boolean, boardFields: string[]): void {
  update(display, (d) => ({
    ...d,
    fields: checked ? boardFields.filter((f) => f === field || d.fields.includes(f)) : d.fields.filter((f) => f !== field)
  }))
}

// Status comes from the project boards, so without a board Status field there is nothing to filter.
const hasStatus = (board: BoardFields): boolean => board.fields.includes('Status')

/** The project's filters in use: a saved Status filter is ignored while the project has no board Status. */
const activeFilters = (project: ProjectRef, board: BoardFields): Filters =>
  hasStatus(board) ? filtersOf(project) : { ...filtersOf(project), status: ANY }

/** The issue's values on the project boards, by field name. */
const valuesOf = (board: BoardFields, issue: Issue): Record<string, string> => board.values[issue.number] ?? {}

function matches(issue: Issue, values: Record<string, string>, f: Filters, viewer: string | null): boolean {
  const status = values.Status === undefined ? NONE : `=${values.Status}`
  const assigned =
    f.assignee === ANY ||
    (f.assignee === NONE ? issue.assignees.length === 0 : issue.assignees.includes(f.assignee === ME ? (viewer ?? '') : f.assignee.slice(1)))
  return (
    (f.status === ANY || status === f.status) &&
    assigned &&
    (f.label === ANY || issue.labels.includes(f.label.slice(1))) &&
    (f.author === ANY || issue.author === f.author.slice(1)) &&
    (f.milestone === ANY || (issue.milestone === null ? NONE : `=${issue.milestone}`) === f.milestone) &&
    (f.type === ANY || issue.type === f.type.slice(1))
  )
}

/** Whether the issue's number, title and labels together hold every word of the search, in any case. */
function matchesSearch(issue: Issue, query: string): boolean {
  const text = [`#${issue.number}`, issue.title, ...issue.labels].join('\n').toLowerCase()
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word))
}

type Option = { value: string; label: string }

/**
 * The given values as options, plus the current value when no issue has it any more. Past what a
 * Select draws, the rest of the values are left out; the current one always stays.
 */
export function options(first: Option[], values: (string | null)[], current: string, order?: string[]): Option[] {
  const present = [...new Set(values.filter((v): v is string => Boolean(v)))]
  const sorted = order ? order.filter((v) => present.includes(v)).concat(present.filter((v) => !order.includes(v))) : present.sort()
  const all = [...first, ...sorted.map((v) => ({ value: `=${v}`, label: v }))].slice(0, MAX_OPTIONS)
  if (all.some((o) => o.value === current)) {
    return all
  }
  return [...all.slice(0, MAX_OPTIONS - 1), { value: current, label: current.startsWith('=') ? current.slice(1) : current }]
}

// The chip tones a display field can pick from, in the order its squares show. Labels start accent, board fields success.
const CHIP_TONES: readonly Tone[] = ['accent', 'success', 'warning', 'danger', 'neutral']
function chipTone(d: Display, field: string | null): Tone {
  // Previously the built-in labels colour shared the board field's "Labels" key.
  const tone = field === null ? d.labelColor ?? d.colors?.Labels : d.colors?.[field]
  return tone && CHIP_TONES.includes(tone) ? tone : field === null ? 'accent' : 'success'
}

function setChipTone(field: string | null, tone: Tone): void {
  update(display, (d) => ({
    ...d,
    // Capture the legacy labels colour before a board field named Labels can overwrite it.
    labelColor: field === null ? tone : chipTone(d, null),
    ...(field === null ? {} : { colors: { ...d.colors, [field]: tone } })
  }))
}

// A GitHub label or a board field's value as a tinted chip with small rounded corners; a Badge is always fully rounded.
function chip(text: string, tone: Tone) {
  return (
    <Box background={tone} radius="sm" paddingX="sm" paddingY="xs">
      <Text size="xs" muted>
        {text}
      </Text>
    </Box>
  )
}

// Icon sizes in pixels: an agent beside a session's name, and a detail icon beside its worktree or branch.
const AGENT_ICON_PX = 12
const DETAIL_ICON_PX = 12
// The plugin's rocket beside the project dropdown.
const PROJECT_ICON_PX = 16
// The corner of an issue's card that Start or its activity sits in, as wide as an xs icon button.
const CORNER_PX = 24
// How far a session's worktree and branch sit in under its name: past the agent icon, so they line up with the name.
const DETAIL_INDENT_PX = AGENT_ICON_PX + 4

function Icon({ src, alt, px }: { src: string; alt: string; px: number }) {
  return (
    <Box width={px} minWidth={px} shrink={false}>
      <Image src={src} alt={alt} size="xs" />
    </Box>
  )
}

// An agent session as Orca's sidebar shows it: the agent's icon, in colour while it works, and the session's name, set
// in by `indent` when it is a subagent.
function SessionLine({ agent, indent }: { agent: AgentSession; indent: number }) {
  const icon = agentIcon(agent.agent, env.theme.colorScheme, agent.working)
  const name = agentLabel(agent.agent ?? 'agent')
  return (
    <Box direction="row" align="center" gap="xs" minWidth={0}>
      {indent ? <Box width={indent} minWidth={indent} shrink={false} /> : null}
      {icon ? <Icon src={icon} alt={agent.working ? `${name}, working` : name} px={AGENT_ICON_PX} /> : null}
      <Box minWidth={0}>
        <Text size="xs" muted truncate>
          {agent.title}
        </Text>
      </Box>
      {/* An agent without an icon shows a dot after its name while it works. */}
      {agent.working && !icon ? (
        <Box shrink={false}>
          <Text size="xs" tone="success">
            ●
          </Text>
        </Box>
      ) : null}
    </Box>
  )
}

/** The worktree or branch of an issue's session, or both when they share a name, muted under its agent sessions. */
const DETAIL_ALT = { worktree: 'Worktree', branch: 'Branch' } as const

function DetailLine({ icons, text }: { icons: (keyof typeof DETAIL_ALT)[]; text: string }) {
  return (
    <Box direction="row" align="center" gap="xs" minWidth={0}>
      {icons.map((icon) => (
        <Icon src={`assets/details/${icon}-${env.theme.colorScheme}.png`} alt={DETAIL_ALT[icon]} px={DETAIL_ICON_PX} />
      ))}
      <Box grow minWidth={0}>
        <Text size="xs" muted truncate>
          {text}
        </Text>
      </Box>
    </Box>
  )
}

// An agent session followed by the subagents it started, each level set in under its parent's name.
function sessionRows(agents: AgentSession[], depth = 0): { agent: AgentSession; depth: number }[] {
  return agents.flatMap((agent) => [{ agent, depth }, ...sessionRows(agent.subagents ?? [], depth + 1)])
}

// Whether any agent in the session, or a subagent it started, is mid-turn.
function anyWorking(agents: AgentSession[]): boolean {
  return agents.some((agent) => agent.working || anyWorking(agent.subagents ?? []))
}

// A session's agents and their subagents, then its worktree and branch; a session with no agents shows those alone.
function SessionBlock({ session }: { session: Session }) {
  const agents = session.agents ?? []
  // A branch named like its worktree shares the worktree's line.
  const details =
    session.branch === session.name ? (
      <DetailLine icons={['worktree', 'branch']} text={session.name} />
    ) : (
      <>
        <DetailLine icons={['worktree']} text={session.name} />
        {session.branch ? <DetailLine icons={['branch']} text={session.branch} /> : null}
      </>
    )
  if (agents.length === 0) {
    return <Box>{details}</Box>
  }
  return (
    <Stack gap="xs">
      {sessionRows(agents).map(({ agent, depth }) => (
        <SessionLine agent={agent} indent={depth * DETAIL_INDENT_PX} />
      ))}
      <Box direction="row" gap="none" minWidth={0}>
        <Box width={DETAIL_INDENT_PX} minWidth={DETAIL_INDENT_PX} shrink={false} />
        <Box grow minWidth={0}>
          {details}
        </Box>
      </Box>
    </Stack>
  )
}

function IssueCard({ project, issue, shown }: { project: ProjectRef; issue: Issue; shown: string[] }) {
  const ready = read(issueList)
  const session = ready?.kind === 'ready' ? ready.sessions[issue.number] : undefined
  const busy = read(starting)[startKey(project, issue)]
  const error = read(startErrors)[startKey(project, issue)]
  const values = valuesOf(read(boards), issue)
  const d = read(display)
  const labels = d.labels ? issue.labels : []
  const fields = shown.filter((field) => values[field])
  const active = session?.working ?? anyWorking(session?.agents ?? [])
  // Older caches have no workingKey, but can still open a working agent whose row is visible.
  const workingKey = session?.workingKey ?? sessionRows(session?.agents ?? []).find(({ agent }) => agent.working)?.agent.key
  return (
    <Box>
      <Stack gap="sm">
        {/* The title wraps beside Start, which stays in the top right corner. */}
        <Box direction="row" align="start" gap="sm" minWidth={0}>
          <Box grow minWidth={0}>
            {/* The labels follow the title on its line, or start the next one when they do not fit. */}
            <Row gap="xs" align="center" wrap>
              {/* The title reads muted, or neutral while an agent works on it; its number stays a link. */}
              <Text size="sm" muted={!active} tone={active ? 'neutral' : undefined}>
                {/* An en space sets the number a little apart from the title, which wraps as before. */}
                <Link href={issue.url}>#{issue.number}</Link>
                {'\u2002'}
                {issue.title}
              </Text>
              {labels.map((label) => chip(label, chipTone(d, null)))}
              {fields.map((field) => chip(values[field]!, chipTone(d, field)))}
            </Row>
          </Box>
          {/* Start's corner shows activity instead while an agent, or a subagent it started, works on the issue.
              Every card keeps the corner's width, so the title and labels never run into it. */}
          <Box width={CORNER_PX} minWidth={CORNER_PX} shrink={false}>
            {active ? (
              <IconButton
                size="xs"
                variant="solid"
                tone="neutral"
                icon="activity"
                label={`Agent working on #${issue.number}`}
                tooltip="Agent working. Opens its session."
                onPress={session && workingKey ? () => openSession(session, workingKey) : undefined}
              />
            ) : session || busy ? null : (
              <IconButton
                size="xs"
                variant="solid"
                tone="accent"
                icon="play"
                label={`Start #${issue.number}`}
                tooltip="Start"
                onPress={() => start(project, issue)}
              />
            )}
          </Box>
        </Box>
        {session ? (
          <SessionBlock session={session} />
        ) : busy ? (
          <Row gap="xs" align="center">
            <Spinner label={`Starting #${issue.number}`} labelHidden />
            <Text size="xs" muted>
              Starting
            </Text>
          </Row>
        ) : null}
        {error ? (
          <Text size="xs" tone="danger">
            {error}
          </Text>
        ) : null}
        <Box height={CARD_END_PX} />
      </Stack>
    </Box>
  )
}

function DisplayFields({ boardFields }: { boardFields: string[] }) {
  const d = read(display)
  return (
    // One field per row: five colour squares do not fit in half the panel's width.
    <Stack gap="none">
      <DisplayToggle
        field={null}
        checked={d.labels}
        onChange={(checked) => update(display, (v) => ({ ...v, labels: checked }))}
      />
      {/* Board fields, when the project has a board, are listed like Labels: no heading of their own. */}
      {boardFields.map((field) => (
        <DisplayToggle
          field={field}
          checked={d.fields.includes(field)}
          onChange={(checked) => toggleField(field, checked, boardFields)}
        />
      ))}
    </Stack>
  )
}

// The side of a colour square, and the width of the name column so every row's squares line up, in pixels.
const SWATCH_PX = 14
const FIELD_NAME_PX = 72

// A Checkbox draws its label in full colour at its own size, so the box has a blank label (Orca refuses
// an empty one) and a small muted name beside it. Only the box toggles; keys distinguish board fields
// from built-in labels. After the name, one square per chip tone; pressing one picks it.
function DisplayToggle({ field, checked, onChange }: { field: string | null; checked: boolean; onChange: (checked: boolean) => void }) {
  const name = field ?? 'Labels'
  const id = field === null ? 'Labels' : `field:${field}`
  const tone = chipTone(read(display), field)
  return (
    <Row gap="none" align="center">
      <Checkbox key={`display:${id}`} label=" " checked={checked} onChange={onChange} />
      <Box width={FIELD_NAME_PX} minWidth={FIELD_NAME_PX} shrink={false}>
        {/* A chosen field's name reads in full colour, an unchosen one muted. */}
        {checked ? (
          <Text size="xs" tone="neutral" truncate>
            {name}
          </Text>
        ) : (
          <Text size="xs" muted truncate>
            {name}
          </Text>
        )}
      </Box>
      {CHIP_TONES.map((option) => (
        <List>
          <ListItem key={`color:${id}:${option}`} onPress={() => setChipTone(field, option)}>
            {/* Each square is its tone's tint; only the picked one has a border, in its own tone
                (neutral's tone border is near the card's colour, so it takes the plain hairline). */}
            <Box
              border={option === tone ? (option === 'neutral' ? true : option) : false}
              background={option}
              radius="none"
              width={SWATCH_PX}
              height={SWATCH_PX}
            />
          </ListItem>
        </List>
      ))}
    </Row>
  )
}

// How far an xs icon button's glyph sits inside its control slot, in pixels: descriptions start under the arrow.
const ICON_INSET_PX = 7

// The height of the line a section's title sits on.
const TITLE_LINE_PX = 32
// Space below an open section's content, setting it apart from the next: well past the largest gap Orca offers.
const SECTION_SPACE_PX = 24
// The space under each issue's separator, before the next issue.
const ISSUE_SPACE_PX = 24
// The extra room under the search, before the issue list.
const SECTIONS_END_PX = 8
// The room under an issue's last line, above its separator.
const CARD_END_PX = 2

// A section header like Power Sessions': an arrow that points right when closed and down when open,
// then the section's muted title, and while open a one-line description above the content.
// Only an open section carries space below it, so closed sections stack close together.
// Only the arrow opens and closes.
function Section({
  title,
  description,
  open,
  onToggle,
  children
}: {
  title: string
  description: string
  open: boolean
  onToggle: () => void
  children?: OrcaNode
}) {
  return (
    <Box shrink={false} gap="none">
      <Box direction="row" align="center" gap="none" minWidth={0}>
        <Box shrink={false}>
          <IconButton icon={open ? 'expand' : 'next'} label={`${open ? 'Close' : 'Open'} ${title}`} size="xs" variant="ghost" onPress={onToggle} />
        </Box>
        <Box grow minWidth={0}>
          <Box direction="row" align="center" height={TITLE_LINE_PX}>
            <Text size="xs" weight="medium" muted>
              {title}
            </Text>
          </Box>
        </Box>
      </Box>
      {open ? (
        <>
          <SectionBody description={description}>{children}</SectionBody>
          <Box height={SECTION_SPACE_PX} shrink={false} />
        </>
      ) : null}
    </Box>
  )
}

// A one-line description, then the content, inset by the arrow button's glyph inset so both start
// under a section's arrow.
function SectionBody({ description, children }: { description: string; children?: OrcaNode }) {
  return (
    <Box direction="row" gap="none" shrink={false}>
      <Box width={ICON_INSET_PX} minWidth={ICON_INSET_PX} shrink={false} />
      <Box grow minWidth={0}>
        <Stack gap="lg">
          <Text size="xs" muted>
            {description}
          </Text>
          {children}
        </Stack>
      </Box>
    </Box>
  )
}

// The filter dropdowns sit two to a row with no visible labels: each one's "any" option names its field,
// and the hidden label stays its accessible name.
function FilterControls({ current, board, applied }: { current: ReadyIssueList; board: BoardFields; applied: number }) {
  const f = filtersOf(current.project)
  const { issues } = current
  const statuses = issues.map((i) => valuesOf(board, i).Status ?? null)
  const hasNoMilestone = issues.some((i) => !i.milestone)
  return (
    <Stack gap="sm">
      <Grid columns={2} gap="sm">
        {hasStatus(board) ? (
          <Select
            labelHidden
            label="Status"
            value={f.status}
            onChange={(v) => setFilter(current.project, 'status', v)}
            options={options(
              [{ value: ANY, label: 'Any status' }, ...(statuses.some((s) => !s) ? [{ value: NONE, label: 'No status' }] : [])],
              statuses,
              f.status,
              board.states
            )}
          />
        ) : null}
        <Select
          labelHidden
          label="Assignee"
          value={f.assignee}
          onChange={(v) => setFilter(current.project, 'assignee', v)}
          options={options(
            [
              { value: ANY, label: 'Any assignee' },
              ...(current.viewer ? [{ value: ME, label: 'Assigned to me' }] : []),
              { value: NONE, label: 'No assignee' }
            ],
            issues.flatMap((i) => i.assignees),
            f.assignee
          )}
        />
        <Select
          labelHidden
          label="Label"
          value={f.label}
          onChange={(v) => setFilter(current.project, 'label', v)}
          options={options([{ value: ANY, label: 'Any label' }], issues.flatMap((i) => i.labels), f.label)}
        />
        <Select
          labelHidden
          label="Author"
          value={f.author}
          onChange={(v) => setFilter(current.project, 'author', v)}
          options={options([{ value: ANY, label: 'Any author' }], issues.map((i) => i.author), f.author)}
        />
        <Select
          labelHidden
          label="Milestone"
          value={f.milestone}
          onChange={(v) => setFilter(current.project, 'milestone', v)}
          options={options(
            [{ value: ANY, label: 'Any milestone' }, ...(hasNoMilestone ? [{ value: NONE, label: 'No milestone' }] : [])],
            issues.map((i) => i.milestone),
            f.milestone
          )}
        />
        <Select
          labelHidden
          label="Issue type"
          value={f.type}
          onChange={(v) => setFilter(current.project, 'type', v)}
          options={options([{ value: ANY, label: 'Any type' }], issues.map((i) => i.type), f.type)}
        />
      </Grid>
      {applied ? (
        <Row>
          <Button
            size="xs"
            variant="ghost"
            icon="close"
            onPress={() => {
              update(filters, ({ [current.project.id]: _, ...rest }) => rest)
              set(cardPage, 0)
            }}
          >
            Clear all
          </Button>
        </Row>
      ) : null}
    </Stack>
  )
}

/** Which matching cards show, and buttons to the previous and next ones, when they do not all fit. `total` is null until the full list loads. */
function CardPager({ page, pages, from, to, total }: { page: number; pages: number; from: number; to: number; total: number | null }) {
  return (
    <Row justify="between" align="center" gap="xs" wrap>
      <Text size="xs" muted>
        {total === null ? `Issues ${from}–${to}` : `Issues ${from}–${to} of ${total}`}
      </Text>
      {/* Text arrows: Orca has an icon for next but none for previous. */}
      <Row gap="xs">
        <Button size="xs" variant="ghost" tooltip="Previous issues" disabled={page === 0} onPress={() => set(cardPage, page - 1)}>
          ←
        </Button>
        <Button size="xs" variant="ghost" tooltip="Next issues" disabled={page >= pages - 1} onPress={() => set(cardPage, page + 1)}>
          →
        </Button>
      </Row>
    </Row>
  )
}

// The room after the search field.
const SEARCH_END_PX = 6

/** The search below the Filter section. */
function SearchField() {
  return (
    <Box direction="row" align="center" gap="none" minWidth={0}>
      <Box grow minWidth={0}>
        <Input label="Search issues" labelHidden placeholder="Search by title, number or label" maxLength={200} value={read(search)} onChange={setSearch} />
      </Box>
      <Box width={SEARCH_END_PX} minWidth={SEARCH_END_PX} shrink={false} />
    </Box>
  )
}

// Pinned below the scrolling content in every state, a failed load included.
function Feedback() {
  return (
    <Row justify="end" gap="xs">
      <IconButton
        icon="rocket"
        label="Request a feature"
        tooltip="Request a feature. Opens an external link to request a feature."
        variant="ghost"
        size="xs"
        onPress={() => void shell.openExternal(FEATURE_FORM)}
      />
      <IconButton
        icon="bug"
        label="Report a bug"
        tooltip="Report a bug. Opens an external link to file a bug."
        variant="ghost"
        size="xs"
        onPress={() => void shell.openExternal(bugReportUrl(read(pluginVersion)))}
      />
    </Row>
  )
}

export default function Panel() {
  return (
    <Box height="100%" gap="sm">
      <Box grow scroll="y">
        {/* The dropdown stays in every state, so another project can be picked while one loads or fails. */}
        <Stack gap="md">
          <ProjectPicker />
          <PanelBody />
        </Stack>
      </Box>
      <Feedback />
    </Box>
  )
}

/** The project list, plus the shown project while the list has not loaded or no longer has it. */
function projectOptions(list: ProjectRef[], current: ProjectRef | null): { value: string; label: string }[] {
  const all = current && !list.some((p) => p.id === current.id) ? [...list, current] : list
  return all.map((p) => ({ value: p.id, label: p.name }))
}

// The plugin's logo beside a dropdown of the GitHub-backed Orca projects, on the shown one.
function ProjectPicker() {
  const current = read(shownProject)
  const options = projectOptions(read(projects), current)
  return (
    <Row gap="xs" align="center">
      <Icon src="assets/icon.png" alt="" px={PROJECT_ICON_PX} />
      <Box grow minWidth={0}>
        <Select
          label="Project"
          labelHidden
          value={current?.id}
          placeholder="Select a project"
          options={options}
          onChange={pickProject}
        />
      </Box>
    </Row>
  )
}

function PanelBody() {
  const current = read(issueList)
  const problem = read(panelError)
  if (problem && !current) {
    return (
      <Stack gap="sm">
        <Text size="sm" tone="danger">{problem}</Text>
        <Row>
          <Button size="sm" variant="ghost" icon="refresh" onPress={loadIssues}>
            Try again
          </Button>
        </Row>
      </Stack>
    )
  }
  const all = read(templates)
  if (!current || !all) {
    return <Spinner label="Loading issues" />
  }
  if (current.kind !== 'ready') {
    return (
      <EmptyState
        title="No GitHub repository"
        description="Pick a project above, or select a workspace with a GitHub repository, to see the issues."
        icon="branch"
      />
    )
  }
  const { project, issues } = current
  const board = read(boards)
  const f = activeFilters(project, board)
  const applied = (Object.keys(NO_FILTERS) as (keyof Filters)[]).filter((k) => f[k] !== ANY).length
  const query = read(search)
  const visible = issues.filter((issue) => matches(issue, valuesOf(board, issue), f, current.viewer) && matchesSearch(issue, query))
  const narrowedBy = !query.trim() ? 'the filters' : applied ? 'the search and filters' : 'the search'
  const pages = Math.max(1, Math.ceil(visible.length / CARDS_PER_PAGE))
  const page = Math.min(read(cardPage), pages - 1)
  const cards = visible.slice(page * CARDS_PER_PAGE, (page + 1) * CARDS_PER_PAGE)
  // The cached part of a longer list has it too, so it does not push the list down when the rest loads.
  const pager =
    pages > 1 || current.partial ? (
      <CardPager page={page} pages={pages} from={page * CARDS_PER_PAGE + 1} to={page * CARDS_PER_PAGE + cards.length} total={current.partial ? null : visible.length} />
    ) : null
  const shown = board.fields.filter((field) => read(display).fields.includes(field))
  const open = read(sections)
  const toggle = (key: keyof Sections) => () => update(sections, (s) => ({ ...s, [key]: !s[key] }))
  return (
    <Stack gap="md">
      {/* An open section carries its own space below it; every section, closed ones too, sits a small gap apart. */}
      <Stack gap="xs">
        <Section
          title="Prompt template"
          description="Set initial prompt at issue start per Orca project"
          open={open.template}
          onToggle={toggle('template')}
        >
          <Stack gap="md">
            <Textarea
              label={`${project.name} prompt template`}
              labelHidden
              rows={rowsFor(templateOf(all, project))}
              value={templateOf(all, project)}
              onChange={(value) => editTemplate(project, value)}
            />
            <Text size="xs" muted>
              Variables: <Code>{'{{issue_url}}'}</Code> <Code>{'{{issue_number}}'}</Code> <Code>{'{{repo}}'}</Code>
            </Text>
          </Stack>
        </Section>
        <Section title="Display fields" description="Fields to be shown inside the issue list below. Squares indicate the background colour for the issue label." open={open.display} onToggle={toggle('display')}>
          <DisplayFields boardFields={board.fields} />
        </Section>
        <Section
          title={applied ? `Filter (${applied})` : 'Filter'}
          description="Narrow the issue list below."
          open={open.filter}
          onToggle={toggle('filter')}
        >
          <FilterControls current={current} board={board} applied={applied} />
        </Section>
        {issues.length ? <SearchField /> : null}
        {/* A little extra room under the search before the issue list. */}
        <Box height={SECTIONS_END_PX} />
      </Stack>
      {problem ? (
        <Row justify="between" align="center" gap="xs" wrap>
          <Text size="xs" tone="danger">
            {problem}
          </Text>
          <Button size="xs" variant="ghost" icon="refresh" onPress={loadIssues}>
            Try again
          </Button>
        </Row>
      ) : null}
      {current.truncated && !current.partial ? (
        <Text size="xs" muted>
          {`Showing the newest ${issues.length} open issues: older ones are left out, and the filters do not reach them.`}
        </Text>
      ) : null}
      {board.truncated && !current.partial ? (
        <Text size="xs" muted>
          Board fields did not load for the oldest issues: filters and fields from the boards miss them.
        </Text>
      ) : null}
      {issues.length === 0 ? (
        <EmptyState title="No open issues" description={`${project.repo} has no open issues.`} icon="check" />
      ) : visible.length === 0 ? (
        <Text size="xs" muted>
          {`${current.partial ? 'None of these' : 'No'} issues match ${narrowedBy}.`}
        </Text>
      ) : (
        // Issues are a plain list, each with a separator close under it and wider space below, instead of bordered cards.
        <Stack gap="none">
          {pager ? (
            // The list's own stack has no gap, so the pager brings its own room above the first issue.
            <Stack gap="xs">
              {pager}
              <Separator />
              <Box height={PAGER_SPACE_PX} />
            </Stack>
          ) : null}
          {cards.map((issue) => (
            <Stack gap="xs">
              <IssueCard project={project} issue={issue} shown={shown} />
              <Separator />
              <Box height={ISSUE_SPACE_PX} />
            </Stack>
          ))}
          {pager}
        </Stack>
      )}
    </Stack>
  )
}
