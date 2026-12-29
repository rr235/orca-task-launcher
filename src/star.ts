// The GitHub star of this plugin's own repo, given as the person signed in to `gh`.
import type { run as runTool } from './cli'
import { FEEDBACK_REPO } from './feedback-forms'
import { ghProblem } from './issues'

type Run = typeof runTool
const STAR = ['api', `user/starred/${FEEDBACK_REPO}`, '--hostname', 'github.com', '--silent']

/** Whether that account starred it. GitHub answers 404 when not; any other failure shows once a star is given. */
export const isStarred = (run: Run): Promise<boolean> => run('gh', STAR).then(() => true, () => false)

/** Stars it, which GitHub takes as often as it is asked, and gives what went wrong, or null. */
export const addStar = (run: Run, log: (message: string) => void): Promise<string | null> =>
  run('gh', [...STAR, '--method', 'PUT']).then(
    () => null,
    (error: Error) => {
      log(`star.add: gh failed: ${error.message}`)
      return ghProblem(error) ?? `GitHub did not add the star: ${error.message.replace(/^gh:\s*/, '')}`
    }
  )
