// What the issue list shows: filters with their counts, search, sorting and groups. Pure, over the
// repo's issues, their board fields and their sessions, so it is tested without a page.
import type { AgentSession, BoardFields, Issue, Session } from '../protocol'

// A real value is stored as `=value`, so a label named like a control never clashes with one.
export const NONE = '*none'
export const ME = '*me'
const encoded = (value: string | null | undefined): string => (value ? `=${value}` : NONE)

export type FacetKey = 'status' | 'session' | 'size' | 'type' | 'assignee' | 'author' | 'milestone'
export type FilterKey = FacetKey | 'labels'
/** Picked values by filter: within one they are alternatives, except labels, which are all required. */
export type Filters = Record<FilterKey, string[]>
const FACETS: readonly FacetKey[] = ['status', 'session', 'size', 'type', 'assignee', 'author', 'milestone']
export const FILTER_KEYS: readonly FilterKey[] = ['status', 'session', 'size', 'type', 'labels', 'assignee', 'milestone', 'author']
export const FILTER_NAMES: Record<FilterKey, string> = {
  status: 'Status',
  session: 'Session',
  size: 'Size',
  type: 'Type',
  labels: 'Labels',
  assignee: 'Assignee',
  milestone: 'Milestone',
  author: 'Author'
}
export const noFilters = (): Filters => ({ status: [], session: [], size: [], type: [], labels: [], assignee: [], author: [], milestone: [] })

export type GroupKey = 'status' | 'size' | 'type' | 'none'
export type SortKey = 'size' | 'newest' | 'oldest'

/** Everything the list is computed from. */
export type ListInput = {
  issues: Issue[]
  sessions: Record<number, Session>
  board: BoardFields
  viewer: string | null
  filters: Filters
  search: string
}

/** Whether any agent in the session, or a subagent it started, is mid-turn. */
export function isWorking(session: Session): boolean {
  const any = (agents: AgentSession[]): boolean => agents.some((agent) => agent.working || any(agent.subagents ?? []))
  return Boolean(session.working) || any(session.agents ?? [])
}

export const boardValue = (board: BoardFields, issue: Issue, field: string): string | null => board.values[issue.number]?.[field] ?? null

/** The issue's values for a filter: only its assignees can be several. */
function valuesOf(key: FacetKey, issue: Issue, input: ListInput): string[] {
  switch (key) {
    case 'status':
      return [encoded(boardValue(input.board, issue, 'Status'))]
    case 'size':
      return [encoded(boardValue(input.board, issue, 'Size'))]
    case 'session': {
      const session = input.sessions[issue.number]
      return [session ? (isWorking(session) ? '=Working' : '=Idle') : NONE]
    }
    case 'assignee':
      return issue.assignees.length ? issue.assignees.map(encoded) : [NONE]
    default:
      return [encoded(issue[key])]
  }
}

/** Status and Size live on the project boards: without that field there is nothing to filter, group or sort by. */
export function hasFacet(key: string, board: BoardFields): boolean {
  return key === 'status' ? board.fields.includes('Status') : key === 'size' ? board.fields.includes('Size') : true
}

function pickedFor(key: FacetKey, input: ListInput): string[] {
  return hasFacet(key, input.board) ? input.filters[key].map((v) => (v === ME && input.viewer ? encoded(input.viewer) : v)) : []
}

/** Whether the issue's number, title and labels together hold every word of the search, in any case. */
function matchesSearch(issue: Issue, words: string[]): boolean {
  const text = [`#${issue.number}`, issue.title, ...issue.labels].join('\n').toLowerCase()
  return words.every((word) => text.includes(word))
}

/** The issues that pass the search and every filter but `skip`. */
export function visibleIssues(input: ListInput, skip?: FacetKey): Issue[] {
  const facets = FACETS.filter((key) => key !== skip)
    .map((key) => [key, pickedFor(key, input)] as const)
    .filter(([, picked]) => picked.length)
  const words = input.search.toLowerCase().split(/\s+/).filter(Boolean)
  return input.issues.filter(
    (issue) =>
      facets.every(([key, picked]) => valuesOf(key, issue, input).some((v) => picked.includes(v))) &&
      input.filters.labels.every((label) => issue.labels.includes(label.slice(1))) &&
      matchesSearch(issue, words)
  )
}

/** The filters in use: a saved Status or Size filter counts only while the boards have that field. */
export function activeFilters(filters: Filters, board: BoardFields): [FilterKey, string][] {
  return FILTER_KEYS.filter((key) => hasFacet(key, board)).flatMap((key) => filters[key].map((v): [FilterKey, string] => [key, v]))
}

export function valueName(key: FilterKey, value: string): string {
  return value === ME ? 'Assigned to me' : value === NONE ? `No ${FILTER_NAMES[key].toLowerCase()}` : value.slice(1)
}

const SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL']
/** Smallest first: shirt sizes, then numbers, then anything else, then no size. */
function sizeRank(size: string | null): number {
  if (!size) {
    return Infinity
  }
  const shirt = SIZES.indexOf(size.toUpperCase())
  return shirt >= 0 ? shirt : Number.isFinite(Number(size)) ? SIZES.length + Number(size) : Number.MAX_VALUE
}

/** The order of a filter's values and of the groups: the furthest status first, sizes from the smallest, the rest by name. */
function ordered(key: FilterKey, values: string[], board: BoardFields): string[] {
  const place = (v: string): number => {
    if (v === NONE) {
      // "No session" leads its row; elsewhere the issues without a value come last.
      return key === 'session' ? -1 : Infinity
    }
    return key === 'status' ? -board.states.indexOf(v.slice(1)) : key === 'size' ? sizeRank(v.slice(1)) : 0
  }
  // Plain labels before the prefixed ones such as `app:web`.
  const prefixed = (v: string) => Number(key === 'labels' && v.includes(':'))
  return [...values].sort((a, b) => {
    const [from, to] = [place(a), place(b)]
    return (from === to ? 0 : from - to) || prefixed(a) - prefixed(b) || a.localeCompare(b)
  })
}

export type FilterOption = { value: string; name: string; count: number; picked: boolean }

/** A filter's values with how many issues each would show, given every other filter; a picked value always stays. */
export function filterOptions(key: FilterKey, input: ListInput): FilterOption[] {
  const picked = input.filters[key]
  const counts = new Map<string, number>()
  const add = (v: string, n: number) => counts.set(v, (counts.get(v) ?? 0) + n)
  const values = (issue: Issue) => (key === 'labels' ? issue.labels.map(encoded) : valuesOf(key, issue, input))
  for (const issue of input.issues) {
    values(issue).forEach((v) => add(v, 0))
  }
  // Labels narrow one another, so a label counts within the issues already shown.
  for (const issue of visibleIssues(input, key === 'labels' ? undefined : key)) {
    values(issue).forEach((v) => add(v, 1))
  }
  picked.filter((v) => v !== ME).forEach((v) => add(v, 0))
  const option = (value: string, count: number): FilterOption => ({ value, name: valueName(key, value), count, picked: picked.includes(value) })
  const options = ordered(key, [...counts.keys()], input.board).map((value) => option(value, counts.get(value) ?? 0))
  return key === 'assignee' && (input.viewer || picked.includes(ME)) ? [option(ME, counts.get(encoded(input.viewer)) ?? 0), ...options] : options
}

export type Choice<K extends string> = [key: K, name: string]
const GROUPS: Choice<GroupKey>[] = [['status', 'Status'], ['size', 'Size'], ['type', 'Type'], ['none', 'None']]
const SORTS: Choice<SortKey>[] = [['size', 'Smallest first'], ['newest', 'Newest first'], ['oldest', 'Oldest first']]
export const groupChoices = (board: BoardFields): Choice<GroupKey>[] => GROUPS.filter(([key]) => hasFacet(key, board))
export const sortChoices = (board: BoardFields): Choice<SortKey>[] => SORTS.filter(([key]) => hasFacet(key, board))

export function sortIssues(issues: Issue[], sort: SortKey, board: BoardFields): Issue[] {
  const newest = (a: Issue, b: Issue) => b.number - a.number
  if (sort === 'oldest') {
    return [...issues].sort((a, b) => -newest(a, b))
  }
  if (sort === 'size' && hasFacet('size', board)) {
    const rank = new Map(issues.map((issue) => [issue, sizeRank(boardValue(board, issue, 'Size'))]))
    const of = (issue: Issue) => rank.get(issue) as number
    return [...issues].sort((a, b) => (of(a) === of(b) ? newest(a, b) : of(a) - of(b)))
  }
  return [...issues].sort(newest)
}

/** `value` is the status, size or type its issues share, null for those without one; `name` is null for the one ungrouped list. */
export type Group = { key: string; name: string | null; value: string | null; issues: Issue[] }

export function groupIssues(issues: Issue[], group: GroupKey, input: ListInput): Group[] {
  if (group === 'none' || !hasFacet(group, input.board)) {
    return issues.length ? [{ key: 'all', name: null, value: null, issues }] : []
  }
  const groups = new Map<string, Issue[]>()
  for (const issue of issues) {
    const value = valuesOf(group, issue, input)[0]!
    groups.set(value, groups.get(value) ?? [])
    groups.get(value)!.push(issue)
  }
  return ordered(group, [...groups.keys()], input.board).map((v) => ({
    key: `${group}|${v}`,
    name: valueName(group, v),
    value: v === NONE ? null : v.slice(1),
    issues: groups.get(v)!
  }))
}

/**
 * A title's parts: `Area - Name - Body` leads with its name, `fix: something` sets its prefix apart, and
 * any other title is its own name. The row always keeps the whole title within reach.
 */
export function titleParts(title: string): { area: string; name: string; body: string } {
  const parts = title.split(' - ')
  if (parts.length >= 3) {
    return { area: parts[0]!, name: parts[1]!, body: parts.slice(2).join(' - ') }
  }
  const split = /^([^:]{1,24}): (\S.*)$/.exec(title)
  if (!split || split[2]!.includes(': ')) {
    return { area: '', name: title, body: '' }
  }
  return { area: split[1]!, name: split[2]!.charAt(0).toUpperCase() + split[2]!.slice(1), body: '' }
}
