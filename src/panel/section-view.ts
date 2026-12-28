// A section of the panel as HTML: a title bar that opens and closes it, and what it holds.
import { act, esc, expanded, tip } from './html'
import type { Section, State } from './store'

/** Plus on a closed section and minus on an open one: the upright stroke folds away. */
const SIGN = '<svg class="icon sign" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" aria-hidden="true"><path d="M3 8h10"/><path class="stem" d="M8 3v10"/></svg>'

const isOpen = (state: State, id: Section): boolean => state.saved.openSections.includes(id)

/** The title bar and, only while it shows, the content. */
function frame(state: State, id: Section, title: string, content: () => string): string {
  const open = isOpen(state, id)
  const shown = open || state.closingSections.has(id)
  return `<section class="section" data-key="section-${id}"><header>${title}</header>${shown ? `<div class="section-content" data-key="section-content"${open ? '' : ' inert'}><div class="section-body">${content()}</div></div>` : ''}</section>`
}

/** A section whose whole title bar opens and closes it. The title can end in a `note` and a `mark`; `action` is a control beside it while the section is open. */
export function sectionView(state: State, id: Section, name: string, content: () => string, { note = '', mark = '', action = '' } = {}): string {
  const title = `<h3><button class="section-title" ${act('section', id)} ${expanded(isOpen(state, id))}><span>${name}</span>${note && `<span class="section-note">${esc(note)}</span>`}${mark}${SIGN}</button></h3>`
  return frame(state, id, `${title}${isOpen(state, id) ? action : ''}`, content)
}

/** A section with `tabs` for a title, so only its sign opens and closes it. */
export function tabbedSection(state: State, id: Section, name: string, tabs: string, content: () => string): string {
  const open = isOpen(state, id)
  return frame(state, id, `${tabs}<button class="section-toggle" ${act('section', id)} ${expanded(open)} ${tip(`${open ? 'Collapse' : 'Expand'} ${name}`)}>${SIGN}</button>`, content)
}
