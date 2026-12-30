// Small pieces of HTML both views draw with. Everything from outside goes through `esc`.
import { icon, type IconName } from './icons'

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const esc = (value: unknown): string => String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]!)

/** What a press does, for the page's one click listener. */
export const act = (action: string, value: string | number = ''): string => `type="button" data-action="${action}" data-value="${esc(value)}"`
/** A tooltip that is also the control's name. */
export const tip = (text: string): string => `title="${esc(text)}" aria-label="${esc(text)}"`
export const pressed = (on: boolean): string => `aria-pressed="${on}"`
export const expanded = (on: boolean): string => `aria-expanded="${on}"`
/** The keys that move the row the control is in, among its list. */
export const MOVE_KEYS = 'aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"'
export const on = (condition: unknown, name: string): string => (condition ? ` ${name}` : '')
export const amount = (n: number | string): string => `<span class="amount">${esc(n)}</span>`
export const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`

export const option = (value: string, name: string, selected: boolean): string => `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(name)}</option>`

export function searchBox(input: string, query: string, placeholder: string, label: string): string {
  return `<label class="searchbox">${icon('search', 18)}
    <input type="search" data-input="${esc(input)}" maxlength="200" value="${esc(query)}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}" autocomplete="off" spellcheck="false">
    ${query ? `<button class="square" ${act('erase', input)} ${tip('Clear search')}>${icon('close', 15)}</button>` : '<kbd>/</kbd>'}
  </label>`
}

/** What a textarea holds: the parser drops one line break after the opening tag, so one goes before the text. */
export const textareaText = (text: string): string => `\n${esc(text)}`

/** A centred message in place of a list, with what to do about it. */
export function empty(name: IconName, title: string, text = '', action = ''): string {
  return `<div class="empty">${icon(name, 24)}<strong>${esc(title)}</strong>${text ? `<p>${esc(text)}</p>` : ''}${action}</div>`
}

export const notice = (text: string, action = ''): string => `<div class="notice" role="alert"><span>${esc(text)}</span>${action}</div>`
