// The Favourites, Bots and Sessions sections as HTML. Sessions lists every agent session open
// in Orca, new ones last, whether an issue started it or not; Bots lists Orca's bots with theirs.
import { agentIcon, agentLabel, stateOf } from '../issues'
import type { AgentSession, Bot, OpenSession } from '../protocol'
import { act, empty, esc, expanded, on, pressed, tip } from './html'
import { icon } from './icons'
import { projectLogo } from './project-view'
import { newButton, sectionView } from './section-view'
import type { State } from './store'

const STATE_NAMES: Record<OpenSession['state'], string> = { working: 'Working', waiting: 'Waiting', idle: 'Idle' }

export function agentImage(agent: string | null, size: number): string {
  const file = agentIcon(agent)
  if (file) {
    return `<img class="agent-img" alt="" width="${size}" height="${size}" src="../../${file}">`
  }
  // Grok's mark is black or white, by the theme.
  return agent === 'grok' ? icon('grok', size, 'agent-img') : icon('prompt', size)
}

/** The bot's own picture, or a robot without one. */
function botImage(state: State, worktreeId: string): string {
  const picture = state.saved.botPictures[worktreeId]
  return picture ? `<img class="bot-img" alt="" src="${esc(picture.src)}">` : icon('bot', 16, 'bot-img')
}

/** The class that gives the outline of a tab the colour of the agent. */
const TAB_COLORS: Record<string, string> = { claude: 'claude', 'claude-agent-teams': 'claude', codex: 'codex', grok: 'grok' }
/** The session's agent; half of it joined to the outline of a tab when its workspace has other tabs. */
const tabImage = (s: OpenSession): string => (s.otherTabs ? `<span class="tabs-img${s.agent && s.agent in TAB_COLORS ? ` ${TAB_COLORS[s.agent]}` : ''}">${agentImage(s.agent, 13)}</span>` : agentImage(s.agent, 13))
/** The picture of the bot whose workspace the session runs in, as its own or as a fork of it, else its agent. */
const sessionImage = (state: State, s: OpenSession): string => (s.bot || state.saved.bots?.some((bot) => bot.worktreeId === s.worktreeId) ? botImage(state, s.worktreeId) : tabImage(s))
/** The icon of the session's project in Orca, or nothing for a folder outside any project. */
const projectImage = (state: State, s: OpenSession): string =>
  s.projectLook ? projectLogo({ name: s.project, ...s.projectLook }, state.saved.projectPictures[s.projectLook.id]?.src) : ''
/** The mark of a fork, which has the name of the session it came from. */
const forkMark = (s: OpenSession): string => (s.forked ? `<span class="fork" title="Fork">${icon('fork', 12)}<span class="sr">Fork</span></span>` : '')
/** What a press on the session does. */
const openHint = (s: OpenSession): string => (s.otherTabs ? `Open the workspace of ${s.title}, which has several tabs open` : `Open ${s.title}`)

/** The agents and every subagent under them, each with how deep it is. */
export const allAgents = (agents: AgentSession[], depth = 0): { agent: AgentSession; depth: number }[] =>
  agents.flatMap((agent) => [{ agent, depth }, ...allAgents(agent.subagents ?? [], depth + 1)])

/** The row's button, or while its session is renamed, the same row with a field for the name, which no button can hold. */
const rowMain = (state: State, row: string, name: string, attributes: string, content: (title: string) => string, title: string): string =>
  state.renaming?.row === row
    ? `<div class="${name}">${content(`<input class="rename" data-input="rename" maxlength="200" value="${esc(state.renaming.name)}" aria-label="Session name" autocomplete="off" spellcheck="false">`)}</div>`
    : `<button class="${name}" ${attributes}>${content(title)}</button>`

/** The dot after a session's title: green at work, amber when it needs the person, none while idle. */
const stateDot = (state: OpenSession['state']): string =>
  state === 'idle' ? '' : `<span class="open-state ${state}" title="${STATE_NAMES[state]}"><span class="signal"></span><span class="sr">${STATE_NAMES[state]}</span></span>`

/** How many need the person: the session itself, and those it started. */
const needsOf = (s: OpenSession): number => Number(s.state === 'waiting') + allAgents(s.subagents).filter(({ agent }) => stateOf(agent) === 'waiting').length
/** The mark at the end of a session's title: how many need the person, and the dot while it works. */
const statusMarks = (state: OpenSession['state'], needs: number): string =>
  `${state === 'waiting' ? '' : stateDot(state)}${needs ? `<span class="needs" title="Waiting for you"><span>${needs}</span><span class="sr">Waiting</span></span>` : ''}`
/** A session's or bot's name, in bold while it is unread. */
const nameView = (name: string, title: string, unread = false): string => `<span class="${name}${on(unread, 'unread')}">${esc(title)}</span>${unread ? '<span class="sr">Unread</span>' : ''}`

/** The star of the session or bot `key`. */
function star(state: State, key: string, name: string): string {
  const picked = state.saved.favourites.includes(key)
  return `<button class="square star" ${act('favourite', key)} ${pressed(picked)} ${tip(`${picked ? 'Remove' : 'Add'} ${name} ${picked ? 'from' : 'to'} favourites`)}>${icon('star', 13)}</button>`
}

/** The bot's own open sessions; a fork of one runs in the same workspace and is not among them. */
const botSessions = (state: State, worktreeId: string): OpenSession[] => (state.saved.sessions ?? []).filter((s) => s.bot && s.worktreeId === worktreeId)

type Favourite = { key: string; /** A session, which can be renamed, and not a bot. */ named?: boolean; worktreeId: string; session: string; image: string; /** What a session has after its title: the mark of a fork, and its project's icon. */ marks?: string; title: string; hint: string; state: OpenSession['state']; needs: number; unread?: boolean; closed?: boolean }

/** What a favourite shows: a session while it is open, or a bot, open or not. */
function favouriteOf(state: State, key: string): Favourite | [] {
  const s = state.saved.sessions?.find((one) => one.key === key && !one.bot)
  if (s) {
    return { key, named: true, worktreeId: s.worktreeId, session: key, image: sessionImage(state, s), marks: forkMark(s) + projectImage(state, s), title: s.title, hint: s.otherTabs ? openHint(s) : `Open ${s.title} in ${s.project}`, state: s.state, needs: needsOf(s), unread: s.unread }
  }
  const bot = state.saved.bots?.find((one) => one.worktreeId === key)
  if (!bot) {
    return []
  }
  const own = botSessions(state, key)
  // Of several sessions, the first one the count is of comes first, then one at work, then an unread one.
  const main = own.find((one) => needsOf(one) > 0) ?? own.find((one) => one.state === 'working') ?? own.find((one) => one.unread) ?? own[0]
  return { key, worktreeId: key, session: main?.key ?? '', image: botImage(state, key), title: bot.name, hint: `Open ${bot.name}`, state: main?.state ?? 'idle', needs: own.reduce((sum, one) => sum + needsOf(one), 0), unread: main ? own.some((one) => one.unread) : bot.unread, closed: !main }
}

/** The favourite sessions and bots, from any project. A row drags to its place, except while its name is a field, where a drag selects text. */
export function favouritesSection(state: State): string {
  const row = (f: Favourite) => `<div class="favourite sortable${on(Boolean(f.closed), 'closed')}"${state.renaming?.row === `favourites:${f.key}` ? '' : ' draggable="true"'} data-item="${esc(f.key)}" data-key="favourite-${esc(f.key)}"${f.named ? ` data-menu="favourites:${esc(f.key)}"` : ''}>
      ${rowMain(state, `favourites:${f.key}`, 'favourite-main', `${act('show-session', f.worktreeId)} data-part="${esc(f.session)}" title="${esc(f.hint)}"`, (title) => `${f.image}${title}${f.marks ?? ''}${statusMarks(f.state, f.needs)}`, nameView('favourite-title', f.title, f.unread))}${star(state, f.key, f.title)}
    </div>`
  return sectionView(state, 'favourites', 'Favourites', () => state.saved.favourites.flatMap((key) => favouriteOf(state, key)).map(row).join('') || '<p class="hint">Star a session or bot to keep it here.</p>')
}

/** What a bot is for, under its name. */
const aboutBot = (bot: Bot | undefined): string => (bot?.description ? `<span class="path about"><span>${esc(bot.description)}</span></span>` : '')

/** A session's row, which drags to its place as a favourite does. A bot's own does not: the bots show in Orca's order. */
function sessionRow(state: State, s: OpenSession, bot?: Bot): string {
  const open = (key: string) => `${act('show-session', s.worktreeId)} data-part="${esc(key)}"`
  const workspace = s.workspace === s.title ? '' : s.workspace
  // A branch says which workspace of the project it is; a folder without one goes by its own name.
  const home = s.bot ? workspace : s.branch || !workspace || workspace === s.project ? s.project : `${s.project} / ${workspace}`
  const line = (glyph: 'folder' | 'branch', text: string | null) => (text ? `<span class="path">${icon(glyph, 12)}<span>${esc(text)}</span></span>` : '')
  const drag = s.bot || state.renaming?.row === `sessions:${s.key}` ? '' : ' draggable="true"'
  return `<article class="open-session${on(!s.bot, 'sortable')}${on(s.bot, 'bot-row')}"${drag} data-item="${esc(s.key)}" data-key="open-session-${esc(s.key)}">
    <div class="open-line"${s.bot ? '' : ` data-menu="sessions:${esc(s.key)}"`}>${rowMain(state, `sessions:${s.key}`, 'open-main', `${open(s.key)} title="${esc(openHint(s))}"`, (title) => `
      ${sessionImage(state, s)}
      <span class="open-copy"><span class="open-title">${title}${forkMark(s)}${s.issue ? ` <span class="issue-id">#${s.issue}</span>` : ''}${s.bot ? '' : projectImage(state, s)}${statusMarks(s.state, needsOf(s))}</span>${aboutBot(bot)}${line('folder', home)}${line('branch', s.branch)}</span>
    `, nameView('open-name', s.title, s.unread))}${s.bot ? star(state, s.worktreeId, s.workspace) : star(state, s.key, s.title)}</div>
    ${allAgents(s.subagents)
      .map(({ agent, depth }) => `<button class="agent-task" ${open(agent.key)} title="${esc(`Open ${agent.title}`)}" style="margin-left:${Math.min(depth, 4) * 22}px">${agentImage(agent.agent, 11)}<span><strong>${esc(agentLabel(agent.agent ?? 'agent'))}</strong> ${esc(agent.title)}</span>${stateOf(agent) === 'waiting' ? stateDot('waiting') : '<span class="signal live" role="img" aria-label="Working"></span>'}</button>`)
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
  // The bots' own are under Bots.
  return sessions.filter((s) => !s.bot).map((s) => sessionRow(state, s)).join('') || empty('pulse', 'No open sessions', 'Start an issue, or open an agent anywhere in Orca, and it shows here.')
}

/** A bot without an open session: a press shows its workspace. */
const closedBot = (state: State, bot: Bot): string => `<article class="open-session bot-row closed" data-key="bot-${esc(bot.worktreeId)}">
    <div class="open-line"><button class="open-main" ${act('show-session', bot.worktreeId)} title="${esc(`Open ${bot.name}, which has no open session`)}">
      ${botImage(state, bot.worktreeId)}
      <span class="open-copy"><span class="open-title">${nameView('open-name', bot.name, bot.unread)}</span>${aboutBot(bot)}</span>
    </button>${star(state, bot.worktreeId, bot.name)}</div>
  </article>`

/** Every bot in Orca, each with its open sessions. */
function botList(state: State): string {
  const { bots } = state.saved
  if (!bots) {
    return unknown(state, 'bots')
  }
  if (!bots.length) {
    return '<p class="hint">A bot you add in Orca shows here.</p>'
  }
  return bots.map((bot) => botSessions(state, bot.worktreeId).map((s) => sessionRow(state, s, bot)).join('') || closedBot(state, bot)).join('')
}

const list = (rows: string): string => `<div class="issues" data-key="rows">${rows}</div>`

/** The bots, without a New button: they are made in Orca. */
export const botsSection = (state: State): string => sectionView(state, 'bots', 'Bots', () => list(botList(state)))

export const sessionsSection = (state: State): string =>
  sectionView(state, 'sessions', 'Sessions', () => list(sessionList(state)), '', newButton('new-session', state.popover === 'new-session', 'New session'))
