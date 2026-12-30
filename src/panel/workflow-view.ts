// The Commands section as HTML, for what the code calls workflows: the list, and the colours its form picks from.
import type { WorkflowStatus } from '../protocol'
import { layoutOf } from '../workflows/shared'
import { TONES, type Tone } from '../tones'
import { act, empty, esc, expanded, MOVE_KEYS, notice, on, pressed, tip } from './html'
import { icon } from './icons'
import type { WorkflowState } from './workflow-store'

/** The command's terminal icon in its colour, a pencil while the pointer is on its line: a press opens its form. */
const symbol = (w: WorkflowStatus, editing: string | null): string =>
  `<button class="wf-symbol" ${act('popover', `command:${w.id}`)} ${expanded(editing === w.id)} aria-haspopup="dialog" ${tip(`Edit ${w.name}`)}>${icon('prompt', 16, `tone-${w.color ?? 'gray'}`)}${icon('pencil', 16)}</button>`

const projectName = (state: WorkflowState, id: string): string => state.projects.find((p) => p.id === id)?.name ?? 'Unknown project'
const layoutName = (w: WorkflowStatus): string => (w.newTab ? 'New tab' : layoutOf(w) === 'stacked' ? 'Vertical split' : 'Horizontal split')

/** Only its line drags, so the text of its steps can be selected. */
function workflowRow(state: WorkflowState, w: WorkflowStatus, editing: string | null): string {
  const open = state.open.has(w.id)
  const pending = state.pending[w.id]
  const up = pending ? pending === 'stop' : w.up
  const verb = pending === 'start' ? 'Starting' : pending === 'stop' ? 'Stopping' : up ? 'Stop' : 'Run'
  const label = verb === 'Run' && /^run /i.test(w.name) ? w.name : `${verb} ${w.name}`
  const side = up && w.url ? `<button class="wf-icon" ${act('open-url', w.url)} ${tip(`Open ${w.url} in the browser`)}>${icon('external', 16)}</button>` : ''
  return `<div class="wf-item sortable${on(open, 'expanded')}" data-key="workflow-${esc(w.id)}" data-item="${esc(w.id)}">
    <div class="wf-line" draggable="true">${symbol(w, editing)}
      <button class="wf-main" ${act('wf-open', w.id)} ${expanded(open)} ${MOVE_KEYS} title="${esc(`${open ? 'Hide' : 'Show'} steps for ${w.name}`)}">
        <span class="wf-name">${esc(w.name)}</span>${icon('down', 14, 'turn')}
      </button>
      ${side}
      <button class="wf-execute ${up ? 'stop' : 'start'}" ${act(up ? 'wf-stop' : 'wf-start', w.id)} ${tip(label)}${pending ? ' aria-busy="true"' : ''}>${pending ? '<span class="spinner"></span>' : icon(up ? 'stop' : 'play', 12)}</button>
    </div>
    <div class="unfold"${open ? '' : ' inert'}><div class="clip"><div class="wf-output">
      <div class="wf-path">${icon('folder', 14)}<span class="wf-project">${esc(projectName(state, w.projectId))}</span><span>${layoutName(w)}</span></div>
      ${w.steps.map((step, i) => `<code><span aria-hidden="true">${i + 1}</span>${esc(step)}</code>`).join('')}
      ${w.up ? `<button class="ctrl outlined" ${act('wf-show', w.id)}>${icon('prompt', 14)}Show terminal</button>` : ''}
    </div></div></div>
  </div>`
}

/** The commands of every project, whichever is selected; `editing` is the one whose form is open. */
export function workflowBody(state: WorkflowState, editing: string | null = null): string {
  const all = state.list
  const problem = state.error ? notice(state.error, `<button class="ctrl" ${act('wf-retry')}>Try again</button>`) : ''
  let content: string
  if (!all) {
    content = state.error ? '' : '<div class="empty" role="status"><span class="spinner"></span><strong>Loading commands</strong></div>'
  } else if (!all.length) {
    content = empty('layers', 'No commands yet', 'Save what you often run in a project, and run it from here with one click.')
  } else {
    content = all.map((w) => workflowRow(state, w, editing)).join('')
  }
  return `<section class="workflows" data-key="workflows">${problem}<div class="wf-list" data-key="list" role="region" aria-label="Saved commands">${content}</div></section>`
}

/** The colours as buttons that call `action`; one Tab stop, with the arrow keys inside. */
export const swatches = (current: Tone = 'gray', action: string): string =>
  `<div class="wf-palette" role="group" aria-label="Command colour">${TONES.map(([tone, name]) => `<button ${act(action, tone)} ${tip(name)} ${pressed(tone === current)} tabindex="${tone === current ? 0 : -1}"><i class="sw tone-${tone}"></i></button>`).join('')}</div>`
