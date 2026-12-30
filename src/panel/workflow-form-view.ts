// The popover of a new or an existing command as HTML: the form, its buttons, and the list of projects over it.
import { TONES, type Tone } from '../tones'
import { act, esc, expanded, pressed, textareaText, tip } from './html'
import { icon, type IconName } from './icons'
import { byName, projectLogo, projectOption } from './project-view'
import type { State } from './store'
import type { Draft } from './workflow-store'

/** The colours as buttons; one Tab stop, with the arrow keys inside. */
const swatches = (current: Tone = 'gray'): string =>
  `<div class="wf-palette" role="group" aria-label="Command colour">${TONES.map(([tone, name]) => `<button ${act('wf-color', tone)} ${tip(name)} ${pressed(tone === current)} tabindex="${tone === current ? 0 : -1}"><i class="sw tone-${tone}"></i></button>`).join('')}</div>`

/** The form of the command `id`, or of a new one for ''; nothing until its draft is there. */
export function workflowForm(state: State, id: string): { title: string; content: string; footer: string } | null {
  const { draft, projects, choosingProject } = state.workflows
  if (!draft || (draft.id ?? '') !== id) {
    return null
  }
  const project = projects.find((p) => p.id === draft.projectId)
  const text = (field: 'name' | 'url', label: string, placeholder: string, extra = '') =>
    `<input class="wf-${field}-field" data-field="${field}" value="${esc(draft[field])}" aria-label="${label}" placeholder="${placeholder}" autocomplete="off" spellcheck="false"${extra}>`
  const step = (value: string, i: number) => `<div class="wf-step" data-key="step-${i}"><span class="step-index">${i + 1}</span>
    <textarea data-field="steps" data-step="${i}" aria-label="Step ${i + 1}" rows="${value.includes('\n') ? 2 : 1}" spellcheck="false" placeholder="${i ? 'Next step' : 'Such as bun run dev'}">${textareaText(value)}</textarea>
    ${draft.steps.length > 1 ? `<button class="wf-icon" ${act('wf-remove-step', i)} ${tip(`Remove step ${i + 1}`)}>${icon('close', 15)}</button>` : ''}</div>`
  // Where it runs beside the project's other commands, or in a tab of its own.
  const place = (value: Draft['layout'] | 'new-tab', name: string, glyph: IconName) =>
    `<button ${act('wf-layout', value)} ${pressed(value === (draft.newTab ? 'new-tab' : draft.layout))} ${tip(name)}>${icon(glyph, 16)}</button>`
  return {
    title: id ? 'Edit command' : 'New command',
    content: `<div class="wf-editor">
      <div class="wf-place"><button class="new-choice" ${act('wf-projects', 'command-project')} ${expanded(choosingProject)} aria-haspopup="dialog" ${tip(project ? `Project: ${project.name}` : 'Project')}>${project ? projectLogo(project, state.saved.projectPictures[project.id]?.src) : icon('folder', 15)}<span>${esc(project?.name ?? 'Project')}</span>${icon('down', 14)}</button>${text('name', 'Name', 'Command name', ' maxlength="40"')}</div>
      <div class="wf-look">${swatches(draft.color)}<div class="new-surface" role="group" aria-label="Terminal">${place('side-by-side', 'Horizontal split', 'cols')}${place('stacked', 'Vertical split', 'rows')}${place('new-tab', 'New tab', 'tab')}</div></div>
      <div class="wf-steps">${draft.steps.map(step).join('')}<button class="wf-step-add" ${act('wf-step')}>${icon('plus', 14)}Add step</button></div>
      ${text('url', 'URL', 'URL (optional), such as localhost:3000')}</div>`,
    footer: formButtons(state, Boolean(id))
  }
}

function formButtons({ workflows: { formError, saving } }: State, existing: boolean): string {
  const busy = saving ? ' disabled' : ''
  return `<div class="wf-foot">${formError ? `<p class="new-error" role="alert">${esc(formError)}</p>` : ''}
    <div class="new-end"><button class="primary" ${act('wf-save')}${busy}>${existing ? 'Save' : 'Create'}</button><button class="ctrl" ${act('wf-cancel')}>Cancel</button>
      ${existing ? `<button class="ctrl wf-delete" ${act('wf-delete')}${busy}>Delete</button>` : ''}</div></div>`
}

/** The list of projects, over the form, while it is open. */
export function workflowProjects({ workflows: { draft, projects, choosingProject }, saved }: State): string {
  if (!draft || !choosingProject) {
    return ''
  }
  // A project without a checkout here cannot run one; the command's own stays listed so the form tells the truth.
  const options = byName(projects.filter((p) => p.path || p.id === draft.projectId)).map((p) => projectOption('wf-project', p.id, p, p.id === draft.projectId, saved.projectPictures[p.id]?.src))
  return `<section class="pop project-pop list-pop" data-key="command-projects" role="dialog" aria-label="Project"><div class="contents">${options.join('') || '<p class="note">No project in Orca has a checkout on this computer.</p>'}</div></section>`
}
