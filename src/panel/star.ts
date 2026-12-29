// The popover that asks for a GitHub star, and gives it.
import { REPO_URL } from '../feedback-forms'
import { act, esc } from './html'
import { icon } from './icons'
import type { Deps } from './store'

export type StarState = {
  /** Null until known. */
  starred: boolean | null
  adding: boolean
  error: string | null
}

export function starStore({ orca, changed }: Pick<Deps, 'orca' | 'changed'>) {
  const state: StarState = { starred: null, adding: false, error: null }

  /** Looks up whether the account starred it, each time the popover opens: that can change on GitHub too. */
  async function load(): Promise<void> {
    if (state.adding) {
      return
    }
    state.starred = null
    state.error = null
    changed()
    state.starred = await orca.plugin.request('star.given', undefined, { timeoutMs: 20000 }).catch(() => false)
    changed()
  }

  /** True once the star is there. */
  async function add(): Promise<boolean> {
    if (state.adding || state.starred !== false) {
      return false
    }
    state.adding = true
    state.error = null
    changed()
    state.error = await orca.plugin.request('star.add', undefined, { timeoutMs: 20000 }).catch(() => 'Could not add the star. Try again.')
    state.adding = false
    state.starred = state.error === null
    changed()
    return state.starred
  }

  return { state, load, add }
}

export function starView({ starred, adding, error }: StarState): { title: string; content: string; footer: string } {
  const title = 'Support Task Radar'
  const github = (name: string) => `<button class="ctrl" ${act('open-url', REPO_URL)}>${icon('external', 14)}${name}</button>`
  if (starred) {
    return {
      title,
      content: `<p class="feedback-lead" data-key="starred">${icon('done', 17, 'tone-green')}You starred Task Radar. Thank you!</p>`,
      footer: `<div class="wf-foot" data-key="starred-foot"><div class="new-end"><button class="primary" ${act('close')}>Done</button>${github('Open on GitHub')}</div></div>`
    }
  }
  return {
    title,
    content: '<p class="feedback-about" data-key="ask">If you find it useful, add a star to its GitHub repository.</p>',
    footer: `<div class="wf-foot" data-key="ask-foot">${error ? `<p class="new-error" role="alert">${esc(error)}</p>` : ''}
      <div class="new-end"><button class="primary" ${act('star-add')}${adding || starred === null ? ' disabled' : ''}>${icon('star', 14)}${adding ? 'Adding star' : 'Star on GitHub'}</button>${error ? github('Open on GitHub') : `<button class="ctrl" ${act('close')}>Not now</button>`}</div></div>`
  }
}
