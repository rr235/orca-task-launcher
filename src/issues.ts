// Pure reads of the `orca` and `gh` CLI output the issue list is built from, and the worktree create
// command a Start runs. The worker does the I/O; everything here is testable without it.
import type { AgentSession, BoardFields, Bot, Issue, IssueList, OpenSession, ProjectLook, Session } from './protocol'

type WorktreeRow = {
  id?: string
  projectId?: string
  displayName?: string
  branch?: string | null
  linkedIssue?: number | null
  isArchived?: boolean
  isMainWorktree?: boolean
  isBare?: boolean
  hostId?: string
}
type AgentRow = {
  paneKey?: string | null
  /** Set on a session another agent started, such as a review it delegated. */
  parentPaneKey?: string | null
  agentType?: string | null
  /** `working` while the agent is mid-turn; also `blocked`, `waiting` or `done`. */
  state?: string | null
  hasLivePty?: boolean
  conversationName?: string | null
  /** Set on a session forked from another, which keeps that one's name. */
  conversationForked?: boolean
  taskTitle?: string | null
  displayName?: string | null
  prompt?: string | null
  /** Orca's own mark on the session: `unread` from when its turn ends or it asks something until the person opens it. It can stay on through the next turn. */
  activity?: { unread?: boolean }
}
type PsRow = {
  worktreeId?: string
  isActive?: boolean
  /** Whether the workspace itself is unread, with a session open in it or not. */
  unread?: boolean
  agents?: AgentRow[]
  /** Its open terminals; a chat is not one. */
  liveTerminalCount?: number
  /** The project's name, or the group a folder workspace is under. */
  repo?: string
  displayName?: string
  branch?: string | null
  linkedIssue?: number | null
  isArchived?: boolean
  /** The Orca bot this workspace is under: its own, or one it made or was handed. */
  bot?: string | null
  /** Whether this is the bot's own workspace. */
  botHome?: boolean
  path?: string
  /** The computer the workspace is on, `local` for Orca's own. */
  hostId?: string
  /** The workspace's place in Orca's sidebar, highest first; `manualOrder` wins when set. */
  manualOrder?: number | null
  sortOrder?: number | null
}

export const worktreeRows = (listJson: string): WorktreeRow[] =>
  (JSON.parse(listJson) as { result?: { worktrees?: WorktreeRow[] } }).result?.worktrees ?? []
export const psRows = (psJson: string): PsRow[] =>
  (JSON.parse(psJson) as { result?: { worktrees?: PsRow[] } }).result?.worktrees ?? []

/** Orca's project id for the worktree selected in the sidebar, or null when none is selected. */
export function activeProjectId(psJson: string, listJson: string): string | null {
  const active = psRows(psJson).find((row) => row.isActive)?.worktreeId
  if (!active) {
    return null
  }
  return worktreeRows(listJson).find((row) => row.id === active)?.projectId ?? null
}

/** How Orca shows each worktree's project, by worktree id: `orca worktree ps` leaves the project's id out. */
export const looksByWorktree = (listJson: string, looks: ReadonlyMap<string, ProjectLook>): Map<string, ProjectLook> =>
  new Map(worktreeRows(listJson).flatMap(({ id, projectId }) => {
    const look = looks.get(projectId ?? '')
    return id && look ? [[id, look] as const] : []
  }))

// A chat session's pane key; a terminal's is `<tabId>:<leafId>`.
const CHAT_PANE = 'structured-agent-session-'

/** A session's name as Orca's sidebar shows it: its conversation name, else its task or the start of its prompt. */
function titleOf(agent: AgentRow, worktree: string): string {
  const prompt = agent.prompt?.replace(/\s+/g, ' ').trim()
  return (
    agent.conversationName?.trim() ||
    agent.taskTitle?.trim() ||
    agent.displayName?.trim() ||
    (prompt ? (prompt.length > 60 ? `${prompt.slice(0, 59)}…` : prompt) : '') ||
    worktree
  )
}

/**
 * The worktree's agent sessions whose terminal or chat is still open, each with the sessions it started that
 * still work or wait for the person, such as a review it delegated. A finished subagent leaves its place to
 * those under it, and a session whose parent is closed or in another workspace stands on its own.
 */
function agentSessions(agents: AgentRow[], worktree: string): AgentSession[] {
  const open = agents.filter((a): a is AgentRow & { paneKey: string } => Boolean(a.paneKey) && a.hasLivePty !== false)
  const keys = new Set(open.map((a) => a.paneKey))
  const parentOf = (a: AgentRow): string | null => (a.parentPaneKey && keys.has(a.parentPaneKey) ? a.parentPaneKey : null)
  const sessionsUnder = (parent: string | null): AgentSession[] =>
    open
      .filter((a) => parentOf(a) === parent)
      .flatMap((a) => {
        const working = a.state === 'working'
        const waiting = a.state === 'blocked' || a.state === 'waiting'
        const subagents = sessionsUnder(a.paneKey)
        return parent === null || working || waiting
          ? [{ key: a.paneKey, title: titleOf(a, worktree), agent: a.agentType ?? null, chat: a.paneKey.startsWith(CHAT_PANE), working, ...(waiting ? { waiting } : {}), ...(a.activity?.unread && !working ? { unread: true as const } : {}), subagents }]
          : subagents
      })
  return sessionsUnder(null)
}

export const stateOf = (agent: AgentSession): OpenSession['state'] => (agent.working ? 'working' : agent.waiting ? 'waiting' : 'idle')

/** The live worktree linked to each issue of the project, its branch and the agent sessions in it. */
export function sessionsFor(projectId: string, listJson: string, psJson: string): Record<number, Session> {
  const agents = new Map(psRows(psJson).map((row) => [row.worktreeId, row.agents ?? []]))
  const sessions: Record<number, Session> = {}
  for (const row of worktreeRows(listJson)) {
    if (row.projectId !== projectId || row.isArchived || !row.linkedIssue || !row.id) {
      continue
    }
    const name = row.displayName ?? `issue-${row.linkedIssue}`
    const worktreeAgents = agents.get(row.id) ?? []
    sessions[row.linkedIssue] = {
      worktreeId: row.id,
      name,
      branch: row.branch ? row.branch.replace(/^refs\/heads\//, '') : null,
      agents: agentSessions(worktreeAgents, name),
      working: worktreeAgents.some((agent) => agent.state === 'working'),
      workingKey: worktreeAgents.find((agent) => agent.state === 'working' && agent.paneKey && agent.hasLivePty !== false)?.paneKey ?? null
    }
  }
  return sessions
}

/** The workspace's place in Orca's sidebar, highest first. */
const place = (row: PsRow): number => row.manualOrder ?? row.sortOrder ?? 0

/** Orca's bots as its sidebar orders them, with an open session or without, and their folders on this computer. */
export const botsOf = (psJson: string): (Omit<Bot, 'picture' | 'description'> & { folder: string | null })[] =>
  psRows(psJson)
    .filter((row) => row.botHome && row.worktreeId && !row.isArchived)
    .sort((a, b) => place(b) - place(a))
    .map((row) => ({ worktreeId: row.worktreeId as string, name: row.displayName || row.bot || 'Bot', folder: (row.path && (row.hostId ?? 'local') === 'local' && row.path) || null, ...(row.unread ? { unread: true as const } : {}) }))

/** A run Orca starts by itself in a bot's workspace, such as to tidy its memory, by the fixed start of its prompt: nothing else in `ps` tells it from the bot's own chat. */
const isBackgroundRun = (agent: AgentRow): boolean => /^(Tidy-up|Look around): .*\bOrca started this background run\./s.test(agent.prompt ?? '')

/**
 * Every agent session open in Orca, by project name and then as Orca's sidebar orders their workspaces, so
 * the list holds still as agents change state. A workspace that `tabCounts` misses counts its chats and terminals.
 */
export function openSessions(psJson: string, tabCounts: ReadonlyMap<string, number> = new Map(), looks: ReadonlyMap<string, ProjectLook> = new Map()): OpenSession[] {
  return psRows(psJson)
    .filter((row) => row.worktreeId && !row.isArchived)
    .sort((a, b) => (a.repo ?? '').localeCompare(b.repo ?? '') || place(b) - place(a))
    .flatMap((row) => {
      const workspace = row.displayName ?? ''
      const project = row.repo || 'Other'
      const look = looks.get(row.worktreeId as string)
      const rows = (row.agents ?? []).filter((agent) => !(row.botHome && isBackgroundRun(agent)))
      const agents = agentSessions(rows, workspace)
      const forks = new Set(rows.filter((agent) => agent.conversationForked).map((agent) => agent.paneKey))
      const tabs = tabCounts.get(row.worktreeId as string) ?? agents.filter((agent) => agent.chat).length + (row.liveTerminalCount ?? 0)
      return agents
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((agent): OpenSession => ({
          key: agent.key,
          worktreeId: row.worktreeId as string,
          title: agent.title,
          agent: agent.agent,
          state: stateOf(agent),
          ...(agent.unread ? { unread: true as const } : {}),
          subagents: agent.subagents ?? [],
          workspace,
          branch: row.branch ? row.branch.replace(/^refs\/heads\//, '') : null,
          project,
          ...(look ? { projectLook: look } : {}),
          issue: row.linkedIssue ?? null,
          bot: Boolean(row.botHome) && !forks.has(agent.key),
          ...(forks.has(agent.key) ? { forked: true as const } : {}),
          otherTabs: agent.chat && tabs > 1
        }))
    })
}

/** The id `orca chat rename` takes for the chat in `paneKey`, or null for a terminal session. */
export const chatIdOf = (paneKey: string): string | null => (paneKey.startsWith(CHAT_PANE) ? paneKey.slice(CHAT_PANE.length).split(':')[0] || null : null)

type TerminalRow = { handle?: string; tabId?: string; leafId?: string; orphaned?: boolean; connected?: boolean }

/**
 * The handle of the live terminal running the session in `paneKey`, from `orca terminal list --json`: a
 * terminal session's pane key is its tab and pane, `<tabId>:<leafId>`. Null for a chat, which is not a terminal.
 */
export function terminalHandleFor(listJson: string, paneKey: string): string | null {
  if (paneKey.startsWith(CHAT_PANE)) {
    return null
  }
  const terminals: TerminalRow[] = JSON.parse(listJson)?.result?.terminals ?? []
  const row = terminals.find((t) => t.handle && !t.orphaned && t.connected !== false && `${t.tabId}:${t.leafId}` === paneKey)
  return row?.handle ?? null
}

// Agent icons shipped in assets/agents/, by Orca's agent type.
const AGENT_ICONS: Record<string, string> = { claude: 'claude', 'claude-agent-teams': 'claude', codex: 'codex' }

/** The agent's icon file, or null for an agent without one. */
export const agentIcon = (agent: string | null): string | null => (agent && Object.hasOwn(AGENT_ICONS, agent) ? `assets/agents/${AGENT_ICONS[agent]}.png` : null)

// The issues come from the repo alone. Project boards are optional and load separately: BOARDS_QUERY
// needs the `read:project` scope and boards to exist, and the issues never wait on it.

// GitHub returns at most 100 issues per request, so both queries page through the open issues with
// `$cursor`. A page takes a second or two. The panel waits a minute for an answer, so paging stops
// at MAX_PAGES or once LOAD_DEADLINE_MS have passed: with gh's own 15 s per call, the worker
// answers before the panel stops waiting.
export const PAGE_SIZE = 100
export const MAX_PAGES = 20
export const LOAD_DEADLINE_MS = 40000

/** One page of a repo's open issues with what the panel shows and filters by, and the signed-in login. */
export const ISSUES_QUERY = `query($owner: String!, $name: String!, $cursor: String) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: ${PAGE_SIZE}, after: $cursor, orderBy: {field: CREATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number
        title
        url
        author { login }
        assignees(first: 10) { nodes { login } }
        milestone { title }
        issueType { name }
        labels(first: 20) { nodes { name } }
      }
    }
  }
}`

/** One page of the same issues' values on the owner's project boards, and those boards' fields and Status options. */
export const BOARDS_QUERY = `query($owner: String!, $name: String!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: ${PAGE_SIZE}, after: $cursor, orderBy: {field: CREATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number
        projectItems(first: 10) {
          nodes {
            project { id }
            fieldValues(first: 30) {
              nodes {
                ... on ProjectV2ItemFieldSingleSelectValue { name field { ...FieldName } }
                ... on ProjectV2ItemFieldTextValue { text field { ...FieldName } }
                ... on ProjectV2ItemFieldNumberValue { number field { ...FieldName } }
                ... on ProjectV2ItemFieldDateValue { date field { ...FieldName } }
                ... on ProjectV2ItemFieldIterationValue { title field { ...FieldName } }
              }
            }
          }
        }
      }
    }
    owner {
      ... on Organization { projectsV2(first: 20) { nodes { ...Board } } }
      ... on User { projectsV2(first: 20) { nodes { ...Board } } }
    }
  }
}
fragment FieldName on ProjectV2FieldConfiguration {
  ... on ProjectV2FieldCommon { name }
}
fragment Board on ProjectV2 {
  id
  closed
  fields(first: 50) { nodes { ... on ProjectV2FieldCommon { name dataType } } }
  field(name: "Status") { ... on ProjectV2SingleSelectField { options { name } } }
}`

/** What to fix when `gh` is missing or signed out, or null for any other error. */
export function ghProblem({ message = '', notFound }: { message?: string; notFound?: boolean }): string | null {
  if (notFound) {
    return 'The GitHub CLI (gh) was not found. Install it, run gh auth login, then try again.'
  }
  return /gh auth login|Bad credentials|HTTP 401/i.test(message) ? 'gh is not signed in. Run gh auth login in a terminal, then try again.' : null
}

/** What to fix, or else what failed and the reason `gh` gave. */
export const ghFailure = (error: { message?: string; notFound?: boolean }, failed: string): string =>
  ghProblem(error) ?? `${failed}: ${error.message?.replace(/^gh:\s*/, '') || 'unknown error'}`

/** What the panel says when the issues cannot load, from the error the CLI run gave. */
export function loadErrorMessage(error: { message?: string; notFound?: boolean }, tool: 'orca' | 'gh'): string {
  if (tool === 'orca') {
    return 'Could not reach the Orca CLI. Check that Orca is running, then try again.'
  }
  return ghFailure(error, 'GitHub could not load the issues')
}

// Field types a board owner adds and fills in; the rest mirror the issue itself.
const OWN_FIELD_TYPES = new Set(['SINGLE_SELECT', 'TEXT', 'NUMBER', 'DATE', 'ITERATION'])

type Named = { name?: string } | null
type FieldValue = {
  name?: string
  text?: string
  number?: number | null
  date?: string
  title?: string
  field?: { name?: string } | null
} | null
type GqlIssue = {
  number?: number
  title?: string
  url?: string
  author?: { login?: string } | null
  assignees?: { nodes?: ({ login?: string } | null)[] }
  milestone?: { title?: string } | null
  issueType?: Named
  labels?: { nodes?: Named[] }
  projectItems?: { nodes?: ({ project?: { id?: string }; fieldValues?: { nodes?: FieldValue[] } } | null)[] }
}
type GqlBoard = {
  id?: string
  closed?: boolean
  fields?: { nodes?: ({ name?: string; dataType?: string } | null)[] }
  field?: { options?: Named[] } | null
} | null
type GqlResponse = {
  errors?: { message?: string }[]
  data?: {
    viewer?: { login?: string } | null
    repository?: {
      issues?: { pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }; nodes?: (GqlIssue | null)[] }
      owner?: { projectsV2?: { nodes?: GqlBoard[] } }
    }
  }
}

const names = (list: Named[] | undefined): string[] => (list ?? []).flatMap((n) => (n?.name ? [n.name] : []))

function valueOf(value: FieldValue): string | null {
  if (!value) {
    return null
  }
  if (value.name ?? value.text ?? value.date ?? value.title) {
    return (value.name ?? value.text ?? value.date ?? value.title) as string
  }
  return typeof value.number === 'number' ? String(value.number) : null
}

/** Each field's value on the issue's boards; the first board that sets a field wins. */
function fieldsOf(issue: GqlIssue, own: Set<string>, boards: Set<string>): Record<string, string> {
  const fields: Record<string, string> = Object.create(null)
  for (const item of issue.projectItems?.nodes ?? []) {
    if (!item?.project?.id || !boards.has(item.project.id)) {
      continue
    }
    for (const value of item?.fieldValues?.nodes ?? []) {
      const field = value?.field?.name
      const text = valueOf(value)
      if (field && text && own.has(field) && !(field in fields)) {
        fields[field] = text
      }
    }
  }
  return { ...fields }
}

function dataOf(json: string): NonNullable<GqlResponse['data']> & { repository: { issues: { nodes: (GqlIssue | null)[] } } } {
  const response = JSON.parse(json) as GqlResponse
  if (response.errors?.length) {
    throw new Error(response.errors.map((error) => error.message ?? 'GitHub query failed').join('; '))
  }
  if (!response.data?.repository?.issues?.nodes) {
    throw new Error('GitHub did not return the repository issues.')
  }
  return response.data as ReturnType<typeof dataOf>
}

/** The cursor of the page after this one, or null on the last page or a response without pageInfo. */
export function nextCursor(json: string): string | null {
  const pageInfo = dataOf(json).repository.issues.pageInfo
  return pageInfo?.hasNextPage && pageInfo.endCursor ? pageInfo.endCursor : null
}

/** Arguments for `gh api graphql`: one page of a paged query of the repo's issues, the first without a cursor. */
export function graphqlArgs(repo: string, query: string, cursor: string | null): string[] {
  const [owner, name] = repo.split('/')
  return ['api', 'graphql', '-f', `owner=${owner}`, '-f', `name=${name}`, ...(cursor ? ['-f', `cursor=${cursor}`] : []), '-f', `query=${query}`]
}

export type Pages = { pages: string[]; truncated: boolean }

/**
 * Every page of ISSUES_QUERY or BOARDS_QUERY, fetched in turn from the first. A page with errors
 * rejects at once: the panel never shows part of the list as if it were all. Past `maxPages`, or
 * once `deadlineMs` have passed, the rest is left out and `truncated` says so.
 */
export async function fetchPages(
  fetchPage: (cursor: string | null) => Promise<string>,
  { maxPages = MAX_PAGES, deadlineMs = LOAD_DEADLINE_MS, now = Date.now }: { maxPages?: number; deadlineMs?: number; now?: () => number } = {}
): Promise<Pages> {
  const pages: string[] = []
  const started = now()
  let cursor: string | null = null
  do {
    if (pages.length === maxPages || (pages.length > 0 && now() - started > deadlineMs)) {
      return { pages, truncated: true }
    }
    const page = await fetchPage(cursor)
    pages.push(page)
    cursor = nextCursor(page)
  } while (cursor)
  return { pages, truncated: false }
}

export const NO_BOARDS: BoardFields = { fields: [], states: [], values: {} }

/** The open boards' own fields and states, and each issue's values on them, from the pages of BOARDS_QUERY. */
export function parseBoards(pages: string[]): BoardFields {
  const repositories = pages.map((json) => dataOf(json).repository)
  const repository = repositories[0]
  if (!repository) {
    return NO_BOARDS
  }
  // Every page carries the boards; the first one's are used.
  const boards = (repository.owner?.projectsV2?.nodes ?? []).filter((b) => b && !b.closed)
  const fields = [
    ...new Set(
      boards.flatMap((b) =>
        (b?.fields?.nodes ?? []).flatMap((f) => (f?.name && f.dataType && OWN_FIELD_TYPES.has(f.dataType) ? [f.name] : []))
      )
    )
  ]
  const own = new Set(fields)
  const boardIds = new Set(boards.flatMap((b) => (b?.id ? [b.id] : [])))
  const values: Record<number, Record<string, string>> = {}
  for (const issue of repositories.flatMap((r) => r.issues.nodes)) {
    if (issue?.number) {
      values[issue.number] = fieldsOf(issue, own, boardIds)
    }
  }
  return { fields, states: [...new Set(boards.flatMap((b) => names(b?.field?.options)))], values }
}

/** The repo's open issues and the signed-in login, from the pages of ISSUES_QUERY. */
export function parseRepoIssues(pages: string[]): { issues: Issue[]; viewer: string | null } {
  // The cursor is a position in the creation order, not an offset: an issue opened or closed while
  // the pages load moves no other issue onto a second page.
  const data = pages.map(dataOf)
  const issues = data.flatMap((page) => page.repository.issues.nodes).flatMap((issue): Issue[] => {
    if (!issue?.number || !issue.title || !issue.url) {
      return []
    }
    return [
      {
        number: issue.number,
        title: issue.title,
        url: issue.url,
        labels: names(issue.labels?.nodes),
        assignees: (issue.assignees?.nodes ?? []).flatMap((a) => (a?.login ? [a.login] : [])),
        author: issue.author?.login ?? null,
        milestone: issue.milestone?.title ?? null,
        type: issue.issueType?.name ?? null
      }
    ]
  })
  return { issues, viewer: data[0]?.viewer?.login ?? null }
}

const AGENT_LABELS: Record<string, string> = { claude: 'Claude', 'claude-agent-teams': 'Claude Agent Teams', codex: 'Codex', opencode: 'OpenCode', gemini: 'Gemini' }

export const agentLabel = (agent: string): string =>
  AGENT_LABELS[agent] ?? agent.charAt(0).toUpperCase() + agent.slice(1)

/** `issue-<n>-<first four words of the title>`, the worktree and branch name. */
export function worktreeName(issue: Pick<Issue, 'number' | 'title'>): string {
  const words = issue.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .split('-')
    .filter(Boolean)
    .slice(0, 4)
  return ['issue', String(issue.number), ...words].join('-')
}

/** Arguments for `orca worktree create`: a top-level worktree linked to the issue. */
export function createArgs(input: {
  projectId: string
  issue: Pick<Issue, 'number' | 'title'>
  agent: string | null
  prompt: string
}): string[] {
  const args = [
    'worktree',
    'create',
    '--project',
    input.projectId,
    '--name',
    worktreeName(input.issue),
    '--issue',
    String(input.issue.number),
    '--no-parent',
    '--json'
  ]
  return input.agent ? [...args, '--agent', input.agent, '--prompt', input.prompt] : args
}

/**
 * Runs `load` once per key at a time: a caller that asks while a load for the same key is still
 * running gets that load's answer instead of starting another round of paged `gh` calls.
 */
export function shareInFlight<T>(load: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const running = new Map<string, Promise<T>>()
  return (key) => {
    const existing = running.get(key)
    if (existing) {
      return existing
    }
    const pending = load(key).finally(() => running.delete(key))
    running.set(key, pending)
    return pending
  }
}

// Orca refuses a worker answer of this many bytes of JSON or more.
const MAX_ANSWER_BYTES = 1024 * 1024
// A long list of long titles and many labels can come near it, so a list keeps a margin below.
export const MAX_REPLY_BYTES = 900 * 1024
// A picture's size is known exactly, so it needs less: base64 takes 4 characters for every 3 bytes, after a short prefix.
export const MAX_PICTURE_BYTES = ((MAX_ANSWER_BYTES - 2048) * 3) / 4

// TextEncoder, not Buffer: the panel imports this file too, and its frame has no Node modules.
const encoder = new TextEncoder()
const bytesOf = (value: unknown): number => encoder.encode(JSON.stringify(value)).length

/** The ready list, without its oldest issues past what one answer can carry; `truncated` then says so. */
export function fitList<T extends Extract<IssueList, { kind: 'ready' }>>(list: T, maxBytes = MAX_REPLY_BYTES): T {
  let size = bytesOf(list)
  if (size <= maxBytes) {
    return list
  }
  const issues = [...list.issues]
  // Each issue costs its JSON and a comma; the truncated flag a few bytes more.
  size += 20
  while (issues.length && size > maxBytes) {
    size -= bytesOf(issues.pop()) + 1
  }
  return { ...list, issues, truncated: true }
}

/** The board fields, without the values of the oldest issues past what one answer can carry; `truncated` then says so. */
export function fitBoards(board: BoardFields, maxBytes = MAX_REPLY_BYTES): BoardFields {
  let size = bytesOf(board)
  if (size <= maxBytes) {
    return board
  }
  const values = { ...board.values }
  // The truncated flag costs a few bytes more.
  size += 20
  for (const number of Object.keys(values).map(Number).sort((a, b) => a - b)) {
    if (size <= maxBytes) {
      break
    }
    size -= bytesOf({ [number]: values[number] }) - 1
    delete values[number]
  }
  return { ...board, values, truncated: true }
}
