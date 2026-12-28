// The panel as HTML, from its state: the header, the sections and the popovers. Pure, so
// tests read what it draws without a page; main.ts puts it on the page and handles the presses.
import { agentLabel } from '../issues'
import type { AgentSession, Issue, ProjectRef, Session } from '../protocol'
import { act, amount, empty, esc, expanded, notice, on, option, plural, pressed, searchBox, tip } from './html'
import { icon, type IconName } from './icons'
import {
  activeFilters,
  boardValue,
  FILTER_KEYS,
  FILTER_NAMES,
  filterOptions,
  groupChoices,
  groupIssues,
  hasFacet,
  isWorking,
  sortChoices,
  sortIssues,
  titleParts,
  valueName,
  visibleIssues,
  type FilterKey,
  type FilterOption,
  type Group,
  type GroupKey,
  type ListInput
} from './list'
import { filtersOf, formShown, issuesOfAnother, LABELS_FIELD, AGENT_FIELD, panelProjects, pickingColor, projectWithoutIssues, selectedProject, startKey, templateOf, themeOf, type FieldTone, type State } from './store'
import { TONES, type Tone } from '../tones'
import { appLogo } from './logo'
import { projectOption } from './project-view'
import { sectionView } from './section-view'
import { agentImage, favouritesSection, sessionsSection } from './session-view'
import { colorPicker, workflowBody } from './workflow-view'

// A filter's values drawn before "Show all": a repo can have hundreds of labels.
const OPTIONS_SHOWN = 40
const LABELS_ON_ROW = 2

const LABEL_TONES: Record<string, Tone> = { ui: 'berry', design: 'berry', bug: 'berry', 'tech-debt': 'berry', hitl: 'amber', infra: 'amber', afk: 'green', qa: 'green' }
const FIELD_TONES: Record<string, FieldTone> = { [LABELS_FIELD]: 'auto', [AGENT_FIELD]: 'green', Size: 'gray', Status: 'blue', Priority: 'amber', 'Target date': 'berry', Track: 'blue' }

/** A label keeps one colour everywhere: by its prefix or a known name, else by its text. */
export function labelTone(label: string): Tone {
  if (label.startsWith('app:')) {
    return 'blue'
  }
  if (label.startsWith('pkg:')) {
    return 'violet'
  }
  const hash = [...label].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7)
  return LABEL_TONES[label.toLowerCase()] ?? TONES[hash % TONES.length]![0]
}
const toneOf = (state: State, field: string): FieldTone => state.saved.tones[field] ?? FIELD_TONES[field] ?? 'gray'

const STATUS_MARKS: readonly (readonly [RegExp, IconName, Tone])[] = [
  [/block|hold|wait/i, 'no', 'berry'],
  [/progress|doing|active|started/i, 'progress', 'amber'],
  [/review|test|qa/i, 'eye', 'violet'],
  [/cancel|won.?t|duplicate/i, 'no', 'gray'],
  [/done|complete|closed|shipped|released/i, 'done', 'green'],
  [/ready|to.?do|next|planned|selected|queue/i, 'ready', 'blue']
]
function statusMark(status: string | null, size: number): string {
  const [, name, tone] = status ? (STATUS_MARKS.find(([pattern]) => pattern.test(status)) ?? [null, 'backlog', 'gray']) : [null, 'no', 'gray']
  return icon(name as IconName, size, `status-mark tone-${tone}`)
}

const TYPE_MARKS: Record<string, readonly [IconName, Tone]> = {
  feature: ['feature', 'violet'],
  spike: ['spike', 'amber'],
  task: ['task', 'blue'],
  spec: ['spec', 'berry'],
  research: ['research', 'green'],
  bug: ['bug', 'berry']
}
function typeMark(type: string | null, size: number): string {
  const [name, tone] = TYPE_MARKS[type?.toLowerCase() ?? ''] ?? [type ? 'labels' : 'no', 'gray']
  return icon(name as IconName, size, `tone-${tone}`)
}

/** What the list is computed from; null until a project's issues are known. */
function listInput(state: State): ListInput | null {
  return state.list?.kind === 'ready' && !projectWithoutIssues(state)
    ? { issues: state.list.issues, sessions: state.list.sessions, board: state.board, viewer: state.list.viewer, filters: filtersOf(state), search: state.search }
    : null
}

// ---- header ----

/** An icon that opens a popover, with how much of it is in use. */
function tool(state: State, key: NonNullable<State['popover']>, name: IconName, label: string, applied = 0): string {
  return `<button ${act('popover', key)} class="square${on(applied, 'applied')}" ${expanded(state.popover === key)} aria-haspopup="dialog" ${tip(applied ? `${label}, ${applied} applied` : label)}>${icon(name, 17)}${applied ? amount(applied) : ''}</button>`
}

/** Its icon is the theme that shows; a press switches to the other. */
function themeButton(state: State): string {
  const dark = themeOf(state) === 'dark'
  return `<button class="square" ${act('theme')} ${tip(dark ? 'Switch to light theme' : 'Switch to dark theme')}>${icon(dark ? 'moon' : 'sun', 17)}</button>`
}

/** The selected project, whose dropdown waits while a command's form is open. */
function projectBar(state: State): string {
  const known = state.list || state.error || state.saved.scope === ''
  const name = selectedProject(state)?.name ?? (known ? 'All projects' : 'Loading')
  return `<div class="bar" data-key="project-bar">
    <div class="brand">${appLogo()}${formShown(state) ? `<div class="project"><span>${esc(name)}</span></div>` : `<button class="project" ${act('popover', 'project')} ${expanded(state.popover === 'project')} aria-haspopup="dialog" title="Switch project"><span>${esc(name)}</span>${icon('down', 16)}</button>`}</div>
    <div class="tools">${themeButton(state)}</div>
  </div>`
}

export const headView = (state: State): string => `${projectBar(state)}${state.sessionError ? notice(state.sessionError) : ''}`

// ---- issue rows ----

function chip(state: State, field: string, value: string, name: string): string {
  const tone = toneOf(state, field)
  return `<span class="chip tone-${tone === 'auto' ? labelTone(value) : tone}" title="${esc(`${name} ${value}`)}">${field === 'Size' ? icon('chart', 12) : ''}${esc(value)}</span>`
}

const allAgents = (agents: AgentSession[], depth = 0): { agent: AgentSession; depth: number }[] =>
  agents.flatMap((agent) => [{ agent, depth }, ...allAgents(agent.subagents ?? [], depth + 1)])
/** The agent a session's row shows: the one at work, else the first. */
const leadAgent = (session: Session): AgentSession | undefined => {
  const agents = allAgents(session.agents ?? []).map(({ agent }) => agent)
  return agents.find((a) => a.working) ?? agents[0]
}
const agentName = (agent: AgentSession | undefined): string => agentLabel(agent?.agent ?? 'agent')

function chipsOf(state: State, issue: Issue, open: boolean): string {
  const { fields } = state.saved
  const session = state.list?.kind === 'ready' ? state.list.sessions[issue.number] : undefined
  const chips = state.board.fields.filter((f) => fields.includes(f)).flatMap((f) => {
    const value = boardValue(state.board, issue, f)
    return value ? [chip(state, f, value, f)] : []
  })
  if (session && fields.includes(AGENT_FIELD)) {
    chips.push(chip(state, AGENT_FIELD, agentName(leadAgent(session)), 'Agent'))
  }
  if (fields.includes(LABELS_FIELD)) {
    // An open row shows them all; pressing its title closes it again.
    const hidden = open ? [] : issue.labels.slice(LABELS_ON_ROW)
    chips.push(...issue.labels.slice(0, open ? undefined : LABELS_ON_ROW).map((label) => chip(state, LABELS_FIELD, label, 'Label')))
    if (hidden.length) {
      chips.push(
        `<button class="more" ${act('details', issue.number)} data-part="more" ${expanded(false)} aria-controls="details-${issue.number}" aria-label="${esc(`Show ${hidden.join(', ')}`)}">+${hidden.length}</button>`
      )
    }
  }
  return chips.join('')
}

/** Start, or the session's agent with a dot while it works, which opens the details. */
function rowAction(state: State, project: ProjectRef, issue: Issue, session: Session | undefined, open: boolean): string {
  if (!session) {
    const busy = Boolean(state.starting[startKey(project, issue)])
    return `<button class="run" data-key="run" ${act('start', issue.number)} ${tip(busy ? `Starting #${issue.number}` : `Start #${issue.number}`)}${busy ? ' aria-busy="true"' : ''}>${busy ? '<span class="spinner"></span>' : icon('play', 12)}</button>`
  }
  const working = isWorking(session)
  const agent = leadAgent(session)
  return `<button class="session-status" data-key="session" ${act('details', issue.number)} data-part="session" ${expanded(open)} aria-controls="details-${issue.number}" ${tip(`${agentName(agent)} ${working ? 'working' : 'idle'} on #${issue.number}`)}>${working ? '<span class="signal live"></span>' : ''}${agentImage(agent?.agent ?? null, 15)}${icon('down', 14, 'turn')}</button>`
}

function sessionDetails(issue: Issue, session: Session): string {
  const place = (label: string, icons: IconName[], name: string) =>
    `<div class="path" title="${label}">${icons.map((i) => icon(i, 14)).join('')}<span class="sr">${label} </span><span>${esc(name)}</span></div>`
  const agents = allAgents(session.agents ?? [])
  const key = session.workingKey ?? leadAgent(session)?.key ?? ''
  return `<div class="agent-info">
    ${agents
      .map(
        ({ agent, depth }) => `<button class="agent-task" ${act('open-session', issue.number)} data-part="${esc(agent.key)}" title="${esc(`Open ${agent.title}`)}" style="margin-left:${Math.min(depth, 4) * 22}px">${agentImage(agent.agent, 16)}<span><strong>${esc(agentName(agent))}</strong> ${esc(agent.title)}</span>${agent.working ? '<span class="signal live" role="img" aria-label="Working"></span>' : ''}</button>`
      )
      .join('')}
    ${session.branch && session.branch !== session.name ? place('Worktree', ['folder'], session.name) + place('Branch', ['branch'], session.branch) : place('Worktree and branch', session.branch ? ['folder', 'branch'] : ['folder'], session.name)}
    <div class="agent-controls"><button class="ctrl outlined" ${act('open-session', issue.number)} data-part="${esc(key)}">${icon('prompt', 14)}${agents.length ? 'Open session' : 'Open worktree'}</button></div>
  </div>`
}

function issueRow(state: State, project: ProjectRef, issue: Issue, group: GroupKey): string {
  const session = state.list?.kind === 'ready' ? state.list.sessions[issue.number] : undefined
  const open = state.open.has(issue.number)
  const { area, name, body } = titleParts(issue.title)
  const kind = area || issue.type
  const status = boardValue(state.board, issue, 'Status')
  const labels = state.saved.fields.includes(LABELS_FIELD) ? [] : issue.labels
  const error = state.startErrors[startKey(project, issue)]
  const n = issue.number
  return `<article class="issue${on(open, 'expanded')}" data-key="issue-${n}" data-n="${n}">
    <div class="issue-row">
      <button class="issue-title" ${act('details', n)} ${expanded(open)} aria-controls="details-${n}" aria-label="${esc(`#${n} ${issue.title}`)}"><span>${esc(name)}</span> <span class="issue-id">#${n}</span></button>
      ${body ? `<p class="description">${esc(body)}</p>` : ''}
      <div class="meta">${chipsOf(state, issue, open)}</div>
      ${rowAction(state, project, issue, session, open)}
    </div>
    ${error ? `<p class="row-error" role="alert">${esc(error)}</p>` : ''}
    <div class="unfold" id="details-${n}" role="group" aria-label="Details for #${n}"${open ? '' : ' inert'}><div class="clip"><div class="inline-info">
      <div class="issue-context">
        ${kind ? `<span>${typeMark(issue.type, 15)}${esc(kind)}</span>` : ''}
        ${hasFacet('status', state.board) && (group !== 'status' || !kind) ? `<span>${statusMark(status, 14)}${esc(status ?? 'No status')}</span>` : ''}
        ${issue.assignees.length ? `<span title="Assigned to">${icon('user', 14)}${esc(issue.assignees.join(', '))}</span>` : ''}
        ${issue.milestone ? `<span title="Milestone">${icon('milestone', 14)}${esc(issue.milestone)}</span>` : ''}
        ${labels.map((label) => chip(state, LABELS_FIELD, label, 'Label')).join('')}
        <button class="link" ${act('open-url', issue.url)}>${icon('external', 13)}GitHub</button>
      </div>
      <div class="session-reveal${on(session, 'present')}"><div class="clip">${session ? sessionDetails(issue, session) : ''}</div></div>
    </div></div></div>
  </article>`
}

// ---- issue list ----

function selectedFilters(state: State): string {
  const active = activeFilters(filtersOf(state), state.board)
  return active.length
    ? `<div class="selection" data-key="selection">${active
        .map(([key, value]) => `<button ${act('filter', value)} data-filter="${key}" ${tip(`Remove ${valueName(key, value)} filter`)}>${esc(valueName(key, value))}${icon('close', 13)}</button>`)
        .join('')}<button class="clear" ${act('clear-filters')}>Clear filters</button></div>`
    : ''
}

function groupHeader(group: Group, by: GroupKey, collapsed: boolean): string {
  const mark = by === 'status' ? statusMark(group.value, 15) : by === 'type' ? typeMark(group.value, 15) : icon('size', 15)
  return `<button class="group" ${act('collapse', group.key)} ${expanded(!collapsed)}>${mark}<span>${esc(group.name)}</span><span class="n">${group.issues.length}</span>${icon('down', 16, 'turn')}</button>`
}

const retry = `<button class="ctrl" ${act('retry')}>Try again</button>`

function listContent(state: State, input: ListInput, project: ProjectRef): string {
  const list = state.list as Extract<State['list'], { kind: 'ready' }>
  const matching = visibleIssues(input)
  const partial = Boolean(list.partial)
  if (!matching.length) {
    if (partial) {
      return empty('search', 'Looking through the rest of the issues')
    }
    if (!input.issues.length) {
      return empty('done', 'No open issues', `${project.repo} has no open issues.`)
    }
    return empty('search', 'No issues match', '', `<button class="ctrl" ${act('clear')}>Clear search and filters</button>`)
  }
  const by = state.saved.group
  let left = state.limit
  const groups = groupIssues(sortIssues(matching, state.saved.sort, input.board), by, input).map((group) => {
    const collapsed = group.name !== null && state.saved.collapsed.includes(group.key)
    const shown = !collapsed || state.closingGroups.has(group.key)
    const rows = shown ? group.issues.slice(0, left) : []
    // A collapsed group is its header alone, wherever the page ends.
    const reached = left > 0 || collapsed
    left -= rows.length
    // A group past the page is left for "Show more", so no header stands over rows that are not there.
    return reached ? { html: `<section class="block" data-key="group-${esc(group.key)}">${group.name === null ? '' : groupHeader(group, by, collapsed)}${rows.length ? `<div class="group-rows" data-key="rows-${esc(group.key)}"${collapsed ? ' inert' : ''}>${rows.map((issue) => issueRow(state, project, issue, by)).join('')}</div>` : ''}</section>`, hidden: shown ? group.issues.length - rows.length : 0 } : { html: '', hidden: group.issues.length }
  })
  const hidden = groups.reduce((sum, g) => sum + g.hidden, 0)
  return `${groups.map((g) => g.html).join('')}
    ${hidden ? `<div class="after" data-key="more"><button class="ctrl outlined" ${act('more')}>Show more</button><span>${plural(hidden, 'more issue')}</span></div>` : ''}
    ${partial ? '<p class="note" role="status">Loading the rest of the issues.</p>' : ''}
    ${list.truncated && !partial ? `<p class="note">Showing the newest ${input.issues.length} open issues. Older ones are left out, and the filters do not reach them.</p>` : ''}
    ${state.board.truncated && !partial ? '<p class="note">Board fields did not load for the oldest issues, so filters and fields from the boards miss them.</p>' : ''}`
}

function issuesBody(state: State): string {
  const input = listInput(state)
  const applied = activeFilters(filtersOf(state), state.board).length
  const other = projectWithoutIssues(state)
  let content: string
  if (other) {
    content = empty('branch', 'No GitHub repository', `${other.name} has no issues to show. Pick another project above.`)
  } else if (input && state.project) {
    content = listContent(state, input, state.project)
  } else if (state.error) {
    content = empty('no', state.error, '', retry)
  } else if (state.list?.kind === 'no-project') {
    content = empty('branch', 'No GitHub repository', 'Pick a project above, or select a workspace with a GitHub repository, to see its issues.')
  } else {
    content = '<div class="empty" role="status"><span class="spinner"></span><strong>Loading issues</strong></div>'
  }
  return `${
    input
      ? `<div class="controls" data-key="controls"><div class="searchbar">${searchBox('search', state.search, 'Search issues', 'Search by title, number or label')}
        ${tool(state, 'filter', 'filter', 'Filter issues', applied)}
        ${tool(state, 'view', 'view', 'Display fields, grouping and sorting')}</div>${selectedFilters(state)}</div>`
      : ''
  }
    ${input && state.error ? notice(state.error, retry) : ''}
    <div class="issues" data-key="issues">${content}</div>`
}

/** The feedback links, under the commands. */
const FEEDBACK = `<footer class="feedback" data-key="feedback">
    <button class="square" ${act('feature')} aria-label="Request a feature" title="Request a feature. Opens an external link to request a feature.">${icon('rocket', 12)}</button>
    <button class="square" ${act('bug')} aria-label="Report a bug" title="Report a bug. Opens an external link to file a bug.">${icon('bug', 12)}</button>
  </footer>`

/** The sections that scroll, or the open form of a command. */
export function bodyView(state: State): string {
  if (formShown(state)) {
    return workflowBody(state.workflows)
  }
  const other = issuesOfAnother(state)
  return `<div class="sections" data-key="sections">${favouritesSection(state)}
    ${sectionView(state, 'all', 'Issues', () => issuesBody(state), { note: other ? `in ${other.name}` : '', action: listInput(state) ? tool(state, 'prompt', 'compose', 'Edit the prompt template') : '' })}
    ${sessionsSection(state)}</div>`
}

/** The commands and the feedback links, pinned under the sections; not while a command's form is open. */
export function footView(state: State): string {
  const { workflows } = state
  const running = workflows.list?.some((w) => w.up)
  return formShown(state)
    ? ''
    : sectionView(state, 'workflows', 'Commands', () => workflowBody(workflows, pickingColor(state.popover)), { mark: running ? '<span class="open-state working" title="A command is running"><span class="signal"></span><span class="sr">Running</span></span>' : '' }) + FEEDBACK
}

// ---- popovers ----

const SESSION_MARKS: Record<string, string> = { '=Working': icon('pulse', 15, 'tone-green'), '=Idle': icon('clock', 15) }
function optionMark(key: FilterKey, value: string): string {
  const name = value.startsWith('=') ? value.slice(1) : null
  switch (key) {
    case 'status':
      return statusMark(name, 16)
    case 'session':
      return SESSION_MARKS[value] ?? icon('no', 15)
    case 'type':
      return typeMark(name, 15)
    case 'labels':
      return `<span class="tagdot tone-${labelTone(name ?? '')}"></span>`
    default:
      return ''
  }
}

function filterGroup(state: State, key: FilterKey, input: ListInput): string {
  const all = filterOptions(key, input)
  // A lone "No milestone" or "No type" narrows nothing.
  if (!all.length || (all.length === 1 && !all[0]!.picked && !all[0]!.value.startsWith('='))) {
    return ''
  }
  const full = state.allOptions.has(key) || all.length <= OPTIONS_SHOWN
  const shown = full ? all : all.filter((o, i) => i < OPTIONS_SHOWN || o.picked)
  const button = ({ value, name, count, picked }: FilterOption) =>
    `<button class="opt${on(!count && !picked, 'zero')}" ${act('filter', value)} data-filter="${key}" ${pressed(picked)}>${picked ? icon('check', 15) : optionMark(key, value)}<span>${esc(name)}</span><span class="n">${count}</span></button>`
  return `<h4>${FILTER_NAMES[key]}</h4><div class="options ${key}" role="group" aria-label="${FILTER_NAMES[key]}">${shown.map(button).join('')}${full ? '' : `<button class="clear" ${act('all-options', key)}>Show all ${all.length}</button>`}</div>`
}

function viewSettings(state: State): string {
  const { board, list, saved } = state
  const issues = list?.kind === 'ready' ? list.issues : []
  const sessions = list?.kind === 'ready' ? list.sessions : {}
  const arrange = (key: 'group' | 'sort', name: string, choices: [string, string][]) => {
    // A saved choice whose board field is gone shows as what the list falls back to.
    const current = choices.some(([value]) => value === saved[key]) ? saved[key] : key === 'group' ? 'none' : 'newest'
    return `<label class="arrange">${icon(key)}${name}<span><select data-select="${key}" aria-label="${name}">${choices.map(([value, text]) => option(value, text, value === current)).join('')}</select>${icon('down', 15)}</span></label>`
  }
  const field = (key: string, name: string, has: boolean) => {
    const shown = saved.fields.includes(key)
    const tone = toneOf(state, key)
    const editing = state.toneOf === key && shown && has
    const tones: (readonly [FieldTone, string])[] = key === LABELS_FIELD ? [['auto', 'By label'], ...TONES] : [...TONES]
    return `<div class="field${on(!has, 'unavailable')}">
      <button ${act('field', key)} ${pressed(shown)}${has ? '' : ' disabled title="No values in this project"'}><span class="checkbox">${shown ? icon('check', 13) : ''}</span>${esc(name)}</button>
      ${has ? (shown ? `<button class="swatch" ${act('edit-tone', key)} ${expanded(editing)} ${tip(`Change ${name} colour`)}><i class="sw tone-${tone}"></i>${icon('down', 14)}</button>` : '') : '<small>No values</small>'}</div>
      ${editing ? `<div class="palette" role="group" aria-label="${esc(`${name} colour`)}">${tones.map(([value, text]) => `<button ${act('tone', value)} ${pressed(tone === value)} ${tip(text)}><i class="sw tone-${value}"></i></button>`).join('')}</div>` : ''}`
  }
  const used = new Set(Object.values(board.values).flatMap((values) => Object.keys(values)))
  return `<div class="arrangements">${arrange('group', 'Group by', groupChoices(board))}${arrange('sort', 'Sort by', sortChoices(board))}</div>
    <h4>Display fields</h4><div class="fields">
    ${field(LABELS_FIELD, 'Labels', issues.some((i) => i.labels.length))}
    ${board.fields.map((f) => field(f, f, used.has(f))).join('')}
    ${field(AGENT_FIELD, 'Agent', issues.some((i) => sessions[i.number]))}</div>`
}

const VARIABLES = ['issue_url', 'issue_number', 'repo']
function promptEditor(state: State, project: ProjectRef): string {
  return `<textarea rows="5" data-input="prompt" aria-label="${esc(project.name)} prompt template" spellcheck="false" placeholder="Complete {{issue_url}}">${esc(templateOf(state.templates, project))}</textarea>
    <div class="variables">${VARIABLES.map((v) => `<button ${act('insert', v)} title="Insert this variable">{{${v}}}</button>`).join('')}</div>
    <div class="end"><span>Sent when an issue of this project starts.</span><button class="primary" ${act('close')}>Done</button></div>`
}

/** The projects to select from, or all of them. */
function projectOptions(state: State): string {
  const current = selectedProject(state)?.id
  const options = panelProjects(state).map((p) => projectOption('project', p.id, p, p.id === current, state.saved.projectPictures[p.id]?.src)).join('')
  return projectOption('project', '', { name: 'All projects', icon: { type: 'symbol', name: 'Layers' } }, !current) + options
}

export function popoverView(state: State): string {
  const { popover, project } = state
  const input = listInput(state)
  const picking = pickingColor(popover)
  const picker = picking === null ? null : colorPicker(state.workflows, picking)
  let title = ''
  let content = ''
  let footer = ''
  let clear = ''
  if (popover === 'project') {
    title = 'Switch project'
    content = projectOptions(state)
  } else if (popover === 'prompt' && project) {
    title = 'Prompt template'
    content = promptEditor(state, project)
  } else if (popover === 'filter' && input) {
    title = 'Filters'
    const shown = visibleIssues(input)
    content = FILTER_KEYS.filter((key) => hasFacet(key, state.board)).map((key) => filterGroup(state, key, input)).join('')
    clear = activeFilters(input.filters, state.board).length ? `<button class="clear" ${act('clear-filters')}>Clear filters</button>` : ''
    footer = `<button class="primary" ${act('close')}>Show ${shown.length === input.issues.length ? plural(shown.length, 'issue') : `${shown.length} of ${plural(input.issues.length, 'issue')}`}</button>`
  } else if (popover === 'view' && input) {
    title = 'View options'
    content = viewSettings(state)
  } else if (picker) {
    title = 'Colour'
    content = picker
  } else {
    return ''
  }
  return `<section class="pop ${picker ? 'color' : popover}-pop" data-key="${esc(popover!)}" role="dialog" aria-label="${title}">
    <header><h3>${title}</h3>${clear}<button class="square" ${act('close')} ${tip(`Close ${title.toLowerCase()}`)}>${icon('close', 17)}</button></header>
    <div class="contents">${content}</div>${footer}
  </section>`
}
