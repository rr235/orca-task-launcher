// A project as HTML: its icon, and its row in a list of projects.
import type { ProjectRef } from '../protocol'
import { act, esc, pressed } from './html'
import { icon } from './icons'
import { projectSymbol } from './project-symbols'

// Orca draws a project without a colour of its own in the colour of the text.
const NO_COLOR = '#737373'
/** The project's icon as Orca's sidebar shows it: its picture, or its symbol, emoji or letters in the project's colour. */
export function projectLogo({ name, color, icon: own }: Pick<ProjectRef, 'name' | 'color' | 'icon'>, picture?: string): string {
  if (own?.type === 'picture' && picture) {
    return `<span class="logo picture" aria-hidden="true"><img src="${esc(picture)}" alt=""></span>`
  }
  const mark = own?.type === 'emoji' ? esc(own.emoji)
    : own?.type === 'letters' ? esc(own.text)
    : own ? projectSymbol(own.type === 'symbol' ? own.name : 'Folder')
    : esc([...name.trim()][0]?.toUpperCase() ?? '?')
  return `<span class="logo"${color && color !== NO_COLOR ? ` style="--tone:${esc(color)}"` : ''} aria-hidden="true">${mark}</span>`
}

/** The projects as a list shows them: by name, from A to Z. */
export const byName = <P extends { name: string }>(projects: readonly P[]): P[] => [...projects].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))

export const projectOption = (action: string, id: string, project: Pick<ProjectRef, 'name' | 'color' | 'icon'>, picked: boolean, picture?: string): string =>
  `<button class="pick-project" ${act(action, id)} ${pressed(picked)}>${projectLogo(project, picture)}<span>${esc(project.name)}</span>${picked ? icon('check', 14) : ''}</button>`
