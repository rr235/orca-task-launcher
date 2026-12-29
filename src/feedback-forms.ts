// The bug report and feature request forms, shared by the panel and the worker. Each field's `id` and `heading`
// are those of the web form in .github/ISSUE_TEMPLATE, so an issue reads the same from either, and
// .github/workflows/label-feedback.yml knows the type by the first heading.

export const FEEDBACK_REPO = 'rr235/orca-task-radar'
export const REPO_URL = `https://github.com/${FEEDBACK_REPO}`
/** The reporter's own issues, to see whether one was created. */
export const MY_ISSUES_URL = `${REPO_URL}/issues?q=${encodeURIComponent('is:issue author:@me')}`

export type FeedbackType = 'bug' | 'feature'
/** What is typed, by field id, and `title`. */
export type FeedbackValues = Record<string, string>

type FeedbackField = {
  id: string
  heading: string
  placeholder?: string
  /** Looked up and sent with the report, not asked for. */
  version?: true
  optional?: true
}
type FeedbackForm = { title: string; description: string; template: string; fields: FeedbackField[] }

export const FEEDBACK_FORMS: Record<FeedbackType, FeedbackForm> = {
  bug: {
    title: 'Report a bug',
    description: 'Files a bug report with the maintainer.',
    template: 'bug_report.yml',
    fields: [
      { id: 'version', heading: 'Plugin version', version: true, optional: true },
      { id: 'orca-version', heading: 'Orca version', version: true, optional: true },
      { id: 'os', heading: 'Operating system', version: true, optional: true },
      { id: 'actual', heading: 'Actual behaviour', placeholder: 'What happened, with any error text' },
      { id: 'expected', heading: 'Expected behaviour', placeholder: 'What should have happened' },
      { id: 'steps', heading: 'Steps to reproduce', placeholder: '1. Open the panel' }
    ]
  },
  feature: {
    title: 'Request a feature',
    description: 'Sends a feature request to the maintainer.',
    template: 'feature_request.yml',
    fields: [
      { id: 'problem', heading: 'What are you trying to do?', placeholder: 'The problem or task, before any solution' },
      { id: 'solution', heading: 'Proposed solution', placeholder: 'What Task Radar should do' },
      { id: 'alternatives', heading: 'Alternatives considered', placeholder: 'Workarounds you have tried', optional: true }
    ]
  }
}

export const isFeedback = (value: string | null): value is FeedbackType => value !== null && Object.hasOwn(FEEDBACK_FORMS, value)

/** What is missing before the form can be sent, or null. */
export function feedbackProblem(type: FeedbackType, values: FeedbackValues): string | null {
  if (!values.title?.trim()) {
    return 'Enter an issue name.'
  }
  const missing = FEEDBACK_FORMS[type].fields.find((field) => !field.optional && !values[field.id]?.trim())
  return missing ? `Fill in "${missing.heading}".` : null
}

/** The issue's text, laid out as GitHub does for the web form. */
export const feedbackBody = (type: FeedbackType, values: FeedbackValues): string =>
  FEEDBACK_FORMS[type].fields.map(({ id, heading }) => `### ${heading}\n\n${values[id]?.trim() || '_No response_'}`).join('\n\n')

// GitHub refuses a longer address.
const MAX_URL = 7000
/** The web form, filled in with what was typed. Without the long answers when they do not fit in an address. */
export function feedbackFormUrl(type: FeedbackType, values: FeedbackValues): string {
  const { template, fields } = FEEDBACK_FORMS[type]
  const urlWith = (ids: string[]) => {
    const filled = ids.flatMap((id) => (values[id]?.trim() ? [`&${id}=${encodeURIComponent(values[id].trim())}`] : []))
    return `${REPO_URL}/issues/new?template=${template}${filled.join('')}`
  }
  const full = urlWith(['title', ...fields.map(({ id }) => id)])
  return full.length <= MAX_URL ? full : urlWith(['title', ...fields.filter((f) => f.version).map(({ id }) => id)])
}
