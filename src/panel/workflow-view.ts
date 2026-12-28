// The Commands section as HTML, for what the code calls workflows: the list, the manage view, the form and the colour picker.
import type { WorkflowStatus } from '../protocol'
import { layoutOf } from '../workflows/shared'
import { TONES, type Tone } from '../tones'
import { act, empty, esc, expanded, notice, on, option, pressed, textareaText, tip } from './html'
import { icon } from './icons'
import type { Draft, WorkflowState } from './workflow-store'

/** The command's terminal icon in its colour: a press opens the picker for it. */
const symbol = (w: WorkflowStatus, picking: string | null): string =>
  `<button class="wf-symbol" ${act('popover', `color:${w.id}`)} ${expanded(picking === w.id)} aria-haspopup="dialog" ${tip(`Change the colour of ${w.name}`)}>${icon('prompt', 16, `tone-${w.color ?? 'gray'}`)}</button>`

const projectName = (state: WorkflowState, id: string): string => state.projects.find((p) => p.id === id)?.name ?? 'Unknown project'
const layoutName = (w: WorkflowStatus): string => (w.newTab ? 'New tab' : layoutOf(w) === 'stacked' ? 'Vertical split' : 'Horizontal split')

function workflowRow(state: WorkflowState, w: WorkflowStatus, picking: string | null): string {
  const open = state.open.has(w.id)
  const pending = state.pending[w.id]
  const up = pending ? pending === 'stop' : w.up
  const verb = pending === 'start' ? 'Starting' : pending === 'stop' ? 'Stopping' : up ? 'Stop' : 'Run'
  const label = verb === 'Run' && /^run /i.test(w.name) ? w.name : `${verb} ${w.name}`
  const side = up && w.url ? `<button class="wf-icon" ${act('open-url', w.url)} ${tip(`Open ${w.url} in the browser`)}>${icon('external', 16)}</button>` : ''
  return `<div class="wf-item${on(open, 'expanded')}" data-key="workflow-${esc(w.id)}">
    <div class="wf-line">${symbol(w, picking)}
      <button class="wf-main" ${act('wf-open', w.id)} ${expanded(open)} title="${esc(`${open ? 'Hide' : 'Show'} steps for ${w.name}`)}">
        <span class="wf-name">${esc(w.name)}</span>${w.up ? '<span class="open-state working" title="Running"><span class="signal"></span><span class="sr">Running</span></span>' : ''}${icon('down', 14, 'turn')}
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

function manageRow(w: WorkflowStatus, picking: string | null): string {
  return `<div class="wf-item sortable" draggable="true" data-key="workflow-${esc(w.id)}" data-item="${esc(w.id)}"><div class="wf-line">
    <button class="wf-handle" data-value="${esc(w.id)}" ${tip(`Move ${w.name}: drag, or press the up and down arrow keys`)}>${icon('grip', 17)}</button>${symbol(w, picking)}
    <span class="wf-name">${esc(w.name)}</span>
    <button class="wf-icon" ${act('wf-edit', w.id)} ${tip(`Edit ${w.name}`)}>${icon('pencil', 16)}</button>
  </div></div>`
}

function listBody(state: WorkflowState, picking: string | null): string {
  const all = state.list
  const manage = state.mode === 'manage'
  const problem = state.error ? notice(state.error, `<button class="ctrl" ${act('wf-retry')}>Try again</button>`) : ''
  const tools = manage
    ? `<button class="square" ${act('wf-manage')} ${tip('Done managing commands')}>${icon('check', 17)}</button>`
    : `<button class="primary" ${act('wf-add')} ${tip('New command')}>${icon('plus', 15)}New</button>${all?.length ? `<button class="square" ${act('wf-manage')} ${tip('Manage commands')}>${icon('gear', 17)}</button>` : ''}`
  let content: string
  if (!all) {
    content = state.error ? '' : '<div class="empty" role="status"><span class="spinner"></span><strong>Loading commands</strong></div>'
  } else if (!all.length) {
    content = empty('layers', 'No commands yet', 'Save what you often run in a project, and run it from here with one click.')
  } else {
    content = all.map((w) => (manage ? manageRow(w, picking) : workflowRow(state, w, picking))).join('')
  }
  return `${all ? `<div class="wf-tools" data-key="tools">${tools}</div>` : ''}${problem}<div class="wf-list" data-key="list" role="region" aria-label="Saved commands">${content}</div>`
}

/** The colours as buttons that call `action`; one Tab stop, with the arrow keys inside. */
const swatches = (current: Tone = 'gray', action: string): string =>
  `<div class="wf-palette" role="group" aria-label="Command colour">${TONES.map(([tone, name]) => `<button ${act(action, tone)} ${tip(name)} ${pressed(tone === current)} tabindex="${tone === current ? 0 : -1}"><i class="sw tone-${tone}"></i></button>`).join('')}</div>`

/** The colour popover of a saved command. */
export function colorPicker(state: WorkflowState, id: string): string | null {
  const w = state.list?.find((item) => item.id === id)
  return w ? swatches(w.color, 'wf-pick-color') : null
}

function form(state: WorkflowState, draft: Draft): string {
  const text = (field: 'name' | 'url', placeholder: string, extra = '') =>
    `<input data-field="${field}" value="${esc(draft[field])}" placeholder="${placeholder}" autocomplete="off" spellcheck="false"${extra}>`
  // A project without a checkout here cannot run one; the workflow's own stays listed so the form tells the truth.
  const projects = state.projects.filter((p) => p.path || p.id === draft.projectId)
  const known = projects.some((p) => p.id === draft.projectId)
  const step = (value: string, i: number) => `<div class="wf-step" data-key="step-${i}"><span class="step-index">${i + 1}</span>
    <textarea data-field="steps" data-step="${i}" aria-label="Step ${i + 1}" rows="${value.includes('\n') ? 2 : 1}" spellcheck="false" placeholder="${i ? 'Next step' : 'bun run dev'}">${textareaText(value)}</textarea>
    ${draft.steps.length > 1 ? `<button class="wf-icon" ${act('wf-remove-step', i)} ${tip(`Remove step ${i + 1}`)}>${icon('close', 15)}</button>` : ''}</div>`
  const split = (value: string, name: string, glyph: 'cols' | 'rows') =>
    `<button ${act('wf-layout', value)} ${pressed(draft.layout === value && !draft.newTab)}${draft.newTab ? ' disabled' : ''} aria-label="${name} split pane">${icon(glyph, 16)}${name} split</button>`
  return `<div class="wf-heading"><button class="square" ${act('wf-cancel')} ${tip('Back without saving')}>${icon('back', 17)}</button><h3>${draft.id ? 'Edit command' : 'New command'}</h3></div>
    <div class="wf-fields">
      <label>Project<select data-field="projectId">${known ? '' : option('', 'Choose a project', true)}${projects.map((p) => option(p.id, p.name, p.id === draft.projectId)).join('')}</select></label>
      <label>Name${text('name', 'Command name', ' maxlength="40"')}</label>
    </div>
    <div><div class="wf-choice"><h4>Colour</h4></div>${swatches(draft.color, 'wf-color')}</div>
    <div class="wf-steps"><h4>Steps</h4>${draft.steps.map(step).join('')}<button class="wf-step-add" ${act('wf-step')}>${icon('plus', 14)}Add step</button></div>
    <label>URL (optional)${text('url', 'localhost:3000')}</label>
    <div><div class="wf-choice"><h4>Terminal</h4><label class="wf-check"><input type="checkbox" data-field="newTab"${draft.newTab ? ' checked' : ''}>Open a new tab</label></div>
      <div class="wf-splits" role="group" aria-label="Split pane">${split('side-by-side', 'Horizontal', 'cols')}${split('stacked', 'Vertical', 'rows')}</div></div>`
}

function editorBody(state: WorkflowState): string {
  const existing = Boolean(state.draft?.id)
  const content = state.draft ? form(state, state.draft) : ''
  const busy = state.saving ? ' disabled' : ''
  return `<div class="wf-editor" data-key="editor">${content}</div>
    <div class="wf-foot" data-key="foot">${state.formError ? `<p class="wf-error" role="alert">${esc(state.formError)}</p>` : ''}
    <footer class="wf-savebar"><button class="primary" ${act('wf-save')}${busy}>${existing ? 'Save' : 'Create'}</button><button class="ctrl" ${act('wf-cancel')}>Cancel</button>
      ${existing ? `<button class="ctrl wf-delete" ${act('wf-delete')}${busy}>Delete</button>` : ''}</footer></div>`
}

/** The commands of every project, whichever is selected; `picking` is the command whose colour picker is open. */
export function workflowBody(state: WorkflowState, picking: string | null = null): string {
  const editing = state.mode === 'edit'
  return `<section class="workflows${on(editing, 'editing')}" data-key="workflows-${state.mode}">${editing ? editorBody(state) : listBody(state, picking)}</section>`
}
