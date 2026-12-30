// The New session popover as HTML: the form, and the list one of its choices opens over it.
import type { Surface } from '../protocol'
import { act, esc, expanded, pressed, textareaText, tip } from './html'
import { icon, type IconName } from './icons'
import { canStart, NEW_BRANCH, type NewSessionKey, type NewSessionState } from './new-session-store'
import { byName, projectLogo, projectOption } from './project-view'
import { agentImage } from './session-view'
import type { State } from './store'

const NAMES: Record<NewSessionKey, string> = { project: 'Project', workspace: 'Workspace', agent: 'Agent' }
const GLYPHS: Record<NewSessionKey, IconName> = { project: 'folder', workspace: 'branch', agent: 'prompt' }

type Choice = { id: string; name: string; image: string; option: (picked: boolean) => string }

function choicesFor(state: State, key: NewSessionKey): Choice[] {
  const { choices, projectId } = state.newSession
  if (key === 'project') {
    return byName(choices?.projects ?? []).map((p) => {
      const picture = state.saved.projectPictures[p.id]?.src
      return { id: p.id, name: p.name, image: projectLogo(p, picture), option: (picked) => projectOption('new-pick', p.id, p, picked, picture) }
    })
  }
  const project = choices?.projects.find((p) => p.id === projectId)
  const rows = key === 'agent' ? choices?.agents : choices && [...(project?.workspaces ?? []), ...(project?.folder ? [] : [{ id: NEW_BRANCH, name: 'New branch' }])]
  return (rows ?? []).map(({ id, name }) => {
    const image = key === 'agent' ? agentImage(id, 15) : icon(id === NEW_BRANCH ? 'plus' : project?.folder ? 'folder' : 'branch', 15)
    return { id, name, image, option: (picked) => `<button class="pick-project" ${act('new-pick', id)} ${pressed(picked)}>${image}<span>${esc(name)}</span>${picked ? icon('check', 14) : ''}</button>` }
  })
}

const pickedId = (state: NewSessionState, key: NewSessionKey): string => ({ project: state.projectId, workspace: state.workspaceId, agent: state.agent })[key]

export function newSessionForm(state: State): string {
  const { choices, projectId, workspaceId, branch, surface, prompt, loading, starting, error, list } = state.newSession
  const project = choices?.projects.find((p) => p.id === projectId)
  // A folder without Git has no branch to choose, and mostly one workspace.
  const placed = Boolean(project?.folder && project.workspaces.length < 2)
  // Each shows what is picked, and its name only until there is something to pick.
  const choice = (key: NewSessionKey): string => {
    const current = choicesFor(state, key).find((c) => c.id === pickedId(state.newSession, key))
    return `<button class="new-choice" ${act('new-list', key)} ${expanded(list === key)} aria-haspopup="dialog" ${tip(`${NAMES[key]}${current ? `: ${current.name}` : ''}`)}${loading || starting || !choices ? ' disabled' : ''}>${current?.image ?? icon(GLYPHS[key], 15)}<span>${esc(current?.name ?? NAMES[key])}</span>${icon('down', 14)}</button>`
  }
  const surfaceButton = (value: Surface, glyph: IconName, name: string): string => `<button ${act('new-surface', value)} ${pressed(surface === value)} ${tip(name)}${starting ? ' disabled' : ''}>${icon(glyph, 16)}</button>`
  const branchField = workspaceId === NEW_BRANCH
    ? `<input class="new-branch" data-key="new-branch" data-input="new-branch" maxlength="100" value="${esc(branch)}" placeholder="Branch name, such as feat/dark-mode" aria-label="Branch name" autocomplete="off" spellcheck="false"${starting ? ' disabled' : ''}>`
    : ''
  // With what it starts, then where, then on what.
  return `<div class="new-agent">${choice('agent')}<div class="new-surface" role="group" aria-label="Open as">${surfaceButton('chat', 'chat', 'Open as a chat')}${surfaceButton('terminal', 'prompt', 'Open in a terminal')}</div></div>
    <div class="new-place">${choice('project')}${placed ? '' : choice('workspace')}${branchField}</div>
    <textarea rows="3" data-input="new-prompt" aria-label="Task or goal of the session" placeholder="Task or goal of the session (optional)">${textareaText(prompt)}</textarea>
    ${error ? `<p class="new-error" role="alert">${esc(error)}</p>` : ''}
    <div class="new-end"><button class="primary" ${act('start-session')}${canStart(state.newSession) ? '' : ' disabled'}>${starting ? 'Creating' : 'Create'}</button><button class="ctrl" ${act('new-cancel')}${starting ? ' disabled' : ''}>Cancel</button></div>`
}

/** The list of the choice that is open, over the form, or nothing. */
export function newSessionList(state: State): string {
  const { list } = state.newSession
  return list
    ? `<section class="pop project-pop list-pop" data-key="new-list-${list}" role="dialog" aria-label="${NAMES[list]}"><div class="contents">${choicesFor(state, list).map((c) => c.option(c.id === pickedId(state.newSession, list))).join('')}</div></section>`
    : ''
}
