// The favourites, and the section with the Sessions and Bots tabs, as HTML. Sessions lists every agent session open
// in Orca, by project, whether an issue started it or not; Bots lists Orca's bots with theirs.
import { agentIcon, agentLabel } from '../issues'
import type { AgentSession, Bot, OpenSession } from '../protocol'
import { act, empty, esc, on, pressed, tip } from './html'
import { icon } from './icons'
import { sectionView, tabbedSection } from './section-view'
import { projectSessions, selectedProject, type SessionsTab, type State } from './store'

const STATE_NAMES: Record<OpenSession['state'], string> = { working: 'Working', waiting: 'Waiting', idle: 'Idle' }

/** The sessions of the selected project, or of all. */
export function shownSessions(state: State): OpenSession[] {
  const project = selectedProject(state)
  return projectSessions(state).filter((s) => !project || s.projectId === project.id)
}

export function agentImage(agent: string | null, size: number): string {
  const file = agentIcon(agent)
  return file ? `<img class="agent-img" alt="" width="${size}" height="${size}" src="../../${file}">` : icon('prompt', size)
}

/** The session's agent; half of it joined to the outline of a tab when its workspace has other tabs. */
const sessionImage = (s: OpenSession): string => (s.otherTabs ? `<span class="tabs-img${s.agent === 'claude' || s.agent === 'codex' ? ` ${s.agent}` : ''}">${agentImage(s.agent, 15)}</span>` : agentImage(s.agent, 15))
/** What a press on the session does. */
const openHint = (s: OpenSession): string => (s.otherTabs ? `Open the workspace of ${s.title}, which has several tabs open` : `Open ${s.title}`)

/** The bot's own picture, or a robot without one. */
function botImage(state: State, worktreeId: string): string {
  const picture = state.saved.botPictures[worktreeId]
  return picture ? `<img class="bot-img" alt="" src="${esc(picture.src)}">` : icon('bot', 16, 'bot-img')
}

const allSubagents = (agents: AgentSession[], depth = 0): { agent: AgentSession; depth: number }[] =>
  agents.flatMap((agent) => [{ agent, depth }, ...allSubagents(agent.subagents ?? [], depth + 1)])

/** The dot after a session's title: green at work, amber when it needs the person, none while idle. */
const stateDot = (state: OpenSession['state']): string =>
  state === 'idle' ? '' : `<span class="open-state ${state}" title="${STATE_NAMES[state]}"><span class="signal"></span><span class="sr">${STATE_NAMES[state]}</span></span>`

/** The star of the session or bot `key`. */
function star(state: State, key: string, name: string): string {
  const picked = state.saved.favourites.includes(key)
  return `<button class="square star" ${act('favourite', key)} ${pressed(picked)} ${tip(`${picked ? 'Remove' : 'Add'} ${name} ${picked ? 'from' : 'to'} favourites`)}>${icon('star', 16)}</button>`
}

type Favourite = { key: string; worktreeId: string; session: string; image: string; title: string; hint: string; state: OpenSession['state']; closed?: boolean }

/** What a favourite shows: a session while it is open, or a bot, open or not. */
function favouriteOf(state: State, key: string): Favourite | [] {
  const sessions = state.saved.sessions ?? []
  const s = sessions.find((one) => one.key === key && !one.bot)
  if (s) {
    return { key, worktreeId: s.worktreeId, session: key, image: sessionImage(s), title: s.title, hint: s.otherTabs ? openHint(s) : `Open ${s.title} in ${s.project}`, state: s.state }
  }
  const bot = state.saved.bots?.find((one) => one.worktreeId === key)
  if (!bot) {
    return []
  }
  const own = sessions.filter((one) => one.worktreeId === key)
  // Of several sessions, the one that needs the person comes first, then one at work.
  const main = own.find((one) => one.state === 'waiting') ?? own.find((one) => one.state === 'working') ?? own[0]
  return { key, worktreeId: key, session: main?.key ?? '', image: botImage(state, key), title: bot.name, hint: `Open ${bot.name}`, state: main?.state ?? 'idle', closed: !main }
}

/** The favourite sessions and bots, from any project. */
export function favouritesSection(state: State): string {
  const row = (f: Favourite) => `<div class="favourite${on(Boolean(f.closed), 'closed')}" data-key="favourite-${esc(f.key)}">
      <button class="favourite-main" ${act('show-session', f.worktreeId)} data-part="${esc(f.session)}" title="${esc(f.hint)}">${f.image}<span class="favourite-title">${esc(f.title)}</span>${stateDot(f.state)}</button>${star(state, f.key, f.title)}
    </div>`
  return sectionView(state, 'favourites', 'Favourites', () => state.saved.favourites.flatMap((key) => favouriteOf(state, key)).map(row).join('') || '<p class="hint">Star a session or bot to keep it here.</p>')
}

function sessionRow(state: State, s: OpenSession): string {
  const open = (key: string) => `${act('show-session', s.worktreeId)} data-part="${esc(key)}"`
  const workspace = s.workspace === s.title ? '' : s.workspace
  // A branch says which workspace of the project it is; a folder without one goes by its own name.
  const home = s.bot ? workspace : s.branch || !workspace || workspace === s.project ? s.project : `${s.project} / ${workspace}`
  const place = [home ? `${icon('folder', 13)}<span>${esc(home)}</span>` : '', s.branch ? `${icon('branch', 13)}<span>${esc(s.branch)}</span>` : ''].join('')
  return `<article class="open-session" data-key="open-session-${esc(s.key)}">
    <div class="open-line"><button class="open-main" ${open(s.key)} title="${esc(openHint(s))}">
      ${s.bot ? botImage(state, s.worktreeId) : sessionImage(s)}
      <span class="open-copy"><span class="open-title">${esc(s.title)}${s.issue ? ` <span class="issue-id">#${s.issue}</span>` : ''}${stateDot(s.state)}</span>${place && `<span class="path">${place}</span>`}</span>
    </button>${s.bot ? star(state, s.worktreeId, s.workspace) : star(state, s.key, s.title)}</div>
    ${allSubagents(s.subagents)
      .map(({ agent, depth }) => `<button class="agent-task" ${open(agent.key)} title="${esc(`Open ${agent.title}`)}" style="margin-left:${Math.min(depth, 4) * 22}px">${agentImage(agent.agent, 13)}<span><strong>${esc(agentLabel(agent.agent ?? 'agent'))}</strong> ${esc(agent.title)}</span><span class="signal live" role="img" aria-label="Working"></span></button>`)
      .join('')}
  </article>`
}

/** What shows until the first answer of the worker. */
const unknown = (state: State, what: string): string =>
  state.error
    ? empty('no', `Could not load the ${what}.`, '', `<button class="ctrl" ${act('retry')}>Try again</button>`)
    : `<div class="empty" role="status"><span class="spinner"></span><strong>Loading ${what}</strong></div>`

function sessionList(state: State): string {
  const { sessions } = state.saved
  if (!sessions) {
    return unknown(state, 'sessions')
  }
  if (!projectSessions(state).length) {
    return empty('pulse', 'No open sessions', 'Start an issue, or open an agent anywhere in Orca, and it shows here.')
  }
  const shown = shownSessions(state)
  if (!shown.length) {
    return empty('pulse', 'No open sessions in this project', '', `<button class="ctrl" ${act('project')}>Show all projects</button>`)
  }
  return shown.map((s) => sessionRow(state, s)).join('')
}

/** A bot without an open session: a press shows its workspace. */
const closedBot = (state: State, bot: Bot): string => `<article class="open-session closed" data-key="bot-${esc(bot.worktreeId)}">
    <div class="open-line"><button class="open-main" ${act('show-session', bot.worktreeId)} title="${esc(`Open ${bot.name}, which has no open session`)}">
      ${botImage(state, bot.worktreeId)}
      <span class="open-copy"><span class="open-title">${esc(bot.name)}</span></span>
    </button>${star(state, bot.worktreeId, bot.name)}</div>
  </article>`

/** Every bot in Orca, each with its open sessions. */
function botList(state: State): string {
  const { bots, sessions } = state.saved
  if (!bots) {
    return unknown(state, 'bots')
  }
  if (!bots.length) {
    return empty('bot', 'No bots', 'A bot you add in Orca shows here.')
  }
  return bots.map((bot) => (sessions ?? []).filter((s) => s.worktreeId === bot.worktreeId).map((s) => sessionRow(state, s)).join('') || closedBot(state, bot)).join('')
}

const TABS: readonly (readonly [SessionsTab, string])[] = [['sessions', 'Sessions'], ['bots', 'Bots']]

/** The sessions and the bots as tabs of one section. */
export function sessionsSection(state: State): string {
  const { sessionsTab: shown } = state.saved
  const tabs = `<div class="tabs" role="tablist" aria-label="Sessions and bots">${TABS.map(([tab, name]) => `<button class="tab" role="tab" id="${tab}-tab" ${act('tab', tab)} aria-selected="${tab === shown}" aria-controls="sessions-panel" tabindex="${tab === shown ? 0 : -1}">${name}</button>`).join('')}</div>`
  return tabbedSection(state, 'sessions', 'sessions and bots', tabs, () => `<div id="sessions-panel" role="tabpanel" aria-labelledby="${shown}-tab" data-key="${shown}">
    <div class="issues" data-key="rows">${shown === 'bots' ? botList(state) : sessionList(state)}</div></div>`)
}
