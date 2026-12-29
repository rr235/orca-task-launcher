// The popover of a bug report or a feature request as HTML: its form, or the issue it became.
import { FEEDBACK_FORMS, feedbackFormUrl, MY_ISSUES_URL, type FeedbackType } from '../feedback-forms'
import { canSend, feedbackValues, type FeedbackState } from './feedback-store'
import { act, esc, textareaText } from './html'
import { icon } from './icons'

export function feedbackView(state: FeedbackState, type: FeedbackType): { title: string; content: string; footer: string } {
  const { title, description, fields } = FEEDBACK_FORMS[type]
  const { about, loading, sending } = state
  const created = state.created[type]
  if (created) {
    return {
      title,
      content: `<div class="feedback-result" data-key="created"><p class="feedback-lead">${icon('done', 17, 'tone-green')}Issue #${created.number} created</p>
        <button class="feedback-link" ${act('open-url', created.url)}>${esc(created.url.replace('https://', ''))}</button>
        <p><strong>Recommended:</strong> add screenshots of the ${type === 'bug' ? 'problem' : 'idea'}. Open the issue and paste them into a comment.</p></div>`,
      footer: `<div class="wf-foot" data-key="created-foot"><div class="new-end"><button class="primary" ${act('open-url', created.url)}>${icon('external', 14)}Open issue</button><button class="ctrl" ${act('close')}>Done</button></div></div>`
    }
  }
  const values = feedbackValues(state, type)
  const webForm = `<button class="ctrl" ${act('open-url', feedbackFormUrl(type, values))}>${icon('external', 14)}Open form on GitHub</button>`
  if (about && 'problem' in about.account) {
    return {
      title,
      content: `<div class="feedback-result" data-key="blocked"><p class="feedback-lead">${icon('no', 17, 'tone-berry')}Cannot post from here</p>
        <p role="alert">${esc(about.account.problem)} You can also use the form on GitHub. Anything you typed is kept.</p></div>`,
      footer: `<div class="wf-foot" data-key="blocked-foot"><div class="new-end"><button class="primary" ${act('feedback-load')}${loading ? ' disabled' : ''}>Try again</button>${webForm}</div></div>`
    }
  }
  // What is on its way stays as it was sent.
  const field = (id: string) => `data-feedback="${id}" autocomplete="off"${sending === type ? ' readonly' : ''}`
  const name = (text: string, required: boolean) => `<span>${esc(text)}${required ? '<b class="required" aria-hidden="true">*</b>' : ''}</span>`
  const questions = fields
    .filter((f) => !f.version)
    .map((f) => `<label class="ask" data-key="ask-${f.id}">${name(f.heading, !f.optional)}<textarea ${field(f.id)} rows="2"${f.optional ? '' : ' aria-required="true"'} placeholder="${esc(f.placeholder ?? '')}">${textareaText(values[f.id] ?? '')}</textarea></label>`)
  const error = state.errors[type]
  return {
    title,
    content: `<div class="feedback-form" data-key="form"><p class="feedback-about">${esc(description)}</p><label class="ask" data-key="ask-title">${name('Issue Name', true)}<input ${field('title')} value="${esc(values.title ?? '')}" placeholder="Short 1 line description" maxlength="256" aria-required="true"></label>${questions.join('')}</div>`,
    footer: `<div class="wf-foot" data-key="form-foot">${error ? `<p class="new-error" role="alert">${esc(error.message)}</p>` : ''}
      <div class="new-end"><button class="primary" ${act('feedback-send', type)}${canSend(state) ? '' : ' disabled'}>${sending === type ? 'Sending' : 'Send'}</button><button class="ctrl" ${act('feedback-cancel', type)}${sending === type ? ' disabled' : ''}>Cancel</button>
        ${error?.check ? `<button class="ctrl" ${act('open-url', MY_ISSUES_URL)}>${icon('external', 14)}Check GitHub</button>` : ''}</div></div>`
  }
}
