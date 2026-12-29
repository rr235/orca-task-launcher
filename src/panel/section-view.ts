// A section of the panel as HTML: a title bar that opens and closes it, and what it holds.
import { act, expanded, tip } from './html'
import { icon } from './icons'
import type { Section, State } from './store'

const isOpen = (state: State, id: Section): boolean => state.saved.openSections.includes(id)

/** The title bar and, only while it shows, the content. */
function frame(state: State, id: Section, title: string, content: () => string): string {
  const open = isOpen(state, id)
  const shown = open || state.closingSections.has(id)
  return `<section class="section" data-key="section-${id}"><header>${title}</header>${shown ? `<div class="section-content" data-key="section-content"${open ? '' : ' inert'}><div class="section-body">${content()}</div></div>` : ''}</section>`
}

const sectionTools = (tools: string): string => (tools ? `<div class="section-tools">${tools}</div>` : '')

/** The New button of a section, which opens `popover`. */
export const newButton = (popover: string, open: boolean, name: string): string =>
  `<button class="ctrl new-button" ${act('popover', popover)} ${expanded(open)} aria-haspopup="dialog" ${tip(name)}>${icon('plus', 13)}New</button>`

/** A section whose whole title bar opens and closes it. The title can end in a `mark`, and the bar in `tools`. */
export function sectionView(state: State, id: Section, name: string, content: () => string, mark = '', tools = ''): string {
  const title = `<h3><button class="section-title" ${act('section', id)} ${expanded(isOpen(state, id))}><span>${name}</span>${mark}</button></h3>${sectionTools(tools)}`
  return frame(state, id, title, content)
}
