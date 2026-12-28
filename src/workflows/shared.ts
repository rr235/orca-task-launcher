// Pure helpers both the panel and the worker use for workflows. No Node imports: the panel loads this file.
import type { WorkflowLayout } from '../protocol'

// What would reach past a step once `&&` joins it to the next: `;`, `||`, a line break, a comment, or an `&`
// that starts a background job, unlike the ones in `&&`, `2>&1` and `&>`.
const REACHES_PAST = /[;\n]|\|\||(^|\s)#|(?<![&<>|])&(?![&>])/

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`
const whole = (step: string): string => (REACHES_PAST.test(step) ? `eval ${quoted(step)}` : step)

/** The command a terminal runs for a workflow's steps: each after the one before succeeds as a whole. */
export const runCommand = (steps: readonly string[]): string => (steps.length === 1 ? steps[0]! : steps.map(whole).join(' && '))

/** The same in a terminal the steps ran in before, which can have left its shell in another folder. */
export const rerunCommand = (path: string, steps: readonly string[]): string => [`cd ${quoted(path)}`, ...steps.map(whole)].join(' && ')

/** A workflow's layout: side by side unless it is stored as stacked. */
export const layoutOf = (workflow: { layout?: WorkflowLayout }): WorkflowLayout => (workflow.layout === 'stacked' ? 'stacked' : 'side-by-side')

export const isLayout = (value: unknown): value is WorkflowLayout => value === 'side-by-side' || value === 'stacked'

/**
 * A typed workflow address as the panel stores it: `localhost:3000` becomes `http://localhost:3000`,
 * and a trailing slash goes. Null when it is not an http or https address. Shared by the panel,
 * which checks the form, and the worker, which saves it.
 */
export function normalUrl(raw: string): string | null {
  const text = raw.trim()
  if (!text) {
    return null
  }
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `http://${text}`)
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) {
      return null
    }
    const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path}${url.search}${url.hash}`
  } catch {
    return null
  }
}
