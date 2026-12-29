// What the bug report and feature request popovers hold: what was typed, who it would be posted as, and how posting went.
import { FEEDBACK_FORMS, feedbackProblem, type FeedbackType, type FeedbackValues } from '../feedback-forms'
import type { FeedbackAbout } from '../protocol'
import type { Deps } from './store'

const KEY = 'feedback'
/** What went wrong. `check` means the issue can exist all the same, so the panel points to GitHub first. */
type FeedbackError = { message: string; check?: true }
export type FeedbackState = {
  /** What was typed in each form; kept until it is posted or cancelled. */
  drafts: Record<FeedbackType, FeedbackValues>
  /** Null until first known. */
  about: FeedbackAbout | null
  loading: boolean
  sending: FeedbackType | null
  errors: Partial<Record<FeedbackType, FeedbackError>>
  /** The issues just created, until their popover closes. */
  created: Partial<Record<FeedbackType, { number: number; url: string }>>
}
type Kept = Partial<Pick<FeedbackState, 'drafts'>> & {
  /** The forms whose issue can exist all the same: Orca can close the page while one is on its way. */
  unconfirmed?: FeedbackType[]
}

const UNCONFIRMED: FeedbackError = { message: 'Could not confirm that the issue was created. Check GitHub before trying again.', check: true }

/** What is sent: what was typed, and the versions looked up. */
export const feedbackValues = ({ drafts, about }: FeedbackState, type: FeedbackType): FeedbackValues => ({ ...drafts[type], ...about?.values })
export const canSend = ({ about, loading, sending }: FeedbackState): boolean => !loading && !sending && Boolean(about && 'login' in about.account)

type Options = Pick<Deps, 'orca' | 'local' | 'changed'> & {
  /** The form that was open became an issue, so it does not open again with the panel. */
  posted: (type: FeedbackType) => void
}

export function feedbackStore({ orca, local, changed, posted }: Options) {
  const kept = (local.get(KEY) ?? {}) as Kept
  const state: FeedbackState = {
    drafts: { bug: {}, feature: {}, ...kept.drafts },
    about: null,
    loading: false,
    sending: null,
    errors: Object.fromEntries((kept.unconfirmed ?? []).map((type) => [type, UNCONFIRMED])),
    created: {}
  }
  function persist(): void {
    const { drafts, sending, errors } = state
    const unconfirmed = (Object.keys(FEEDBACK_FORMS) as FeedbackType[]).filter((type) => sending === type || errors[type]?.check)
    local.set(KEY, { drafts, unconfirmed } satisfies Kept)
  }

  /** Looks up the account and the versions, each time a form opens: the account can change meanwhile. */
  async function load(): Promise<void> {
    if (state.loading) {
      return
    }
    state.loading = true
    changed()
    state.about = await orca.plugin
      .request('feedback.about', undefined, { timeoutMs: 40000 })
      .catch((): FeedbackAbout => ({ account: { problem: 'Could not look up your GitHub account.' }, values: state.about?.values ?? {} }))
    state.loading = false
    changed()
  }

  function edit(type: FeedbackType, field: string, value: string): void {
    state.drafts[type] = { ...state.drafts[type], [field]: value }
    persist()
    changed()
  }

  /** Forgets what was typed. */
  function discard(type: FeedbackType): void {
    state.drafts[type] = {}
    delete state.errors[type]
    persist()
    changed()
  }

  /** Posts the form; true once the issue is there. */
  async function send(type: FeedbackType): Promise<boolean> {
    if (!canSend(state)) {
      return false
    }
    const all = feedbackValues(state, type)
    const values = Object.fromEntries(['title', ...FEEDBACK_FORMS[type].fields.map(({ id }) => id)].map((id) => [id, all[id] ?? '']))
    const problem = feedbackProblem(type, values)
    if (problem) {
      state.errors[type] = { message: problem }
      changed()
      return false
    }
    state.sending = type
    delete state.errors[type]
    persist()
    changed()
    const answer = await orca.plugin.request('feedback.send', { type, values }, { timeoutMs: 45000 }).catch(() => ({ kind: 'unconfirmed' }) as const)
    state.sending = null
    if (answer.kind === 'created') {
      state.created[type] = { number: answer.number, url: answer.url }
      state.drafts[type] = {}
      posted(type)
    } else {
      state.errors[type] = answer.kind === 'failed' ? { message: answer.message } : UNCONFIRMED
    }
    persist()
    changed()
    return answer.kind === 'created'
  }

  /** Its popover closed: the next one is a new form. */
  function closed(type: FeedbackType): void {
    delete state.created[type]
  }

  return { state, load, edit, discard, send, closed }
}
