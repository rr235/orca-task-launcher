// What the New session popover holds: what can be chosen, what is, and the start under way.
import type { SessionChoices, SessionTarget, Surface } from '../protocol'
import type { Deps } from './store'

/** What `workspaceId` is while the session gets a branch of its own. */
export const NEW_BRANCH = 'new-branch'
export type NewSessionKey = 'project' | 'workspace' | 'agent'
export type NewSessionState = {
  /** Null until first loaded. */
  choices: SessionChoices | null
  projectId: string
  workspaceId: string
  /** The name of the new branch, as typed. */
  branch: string
  agent: string
  surface: Surface
  /** The first message; kept when the popover closes without a start. */
  prompt: string
  /** The choice whose list is open. */
  list: NewSessionKey | null
  loading: boolean
  starting: boolean
  error: string | null
}

type Options = Pick<Deps, 'orca' | 'changed'> & {
  /** The project the panel shows, chosen when the focused workspace is in none. */
  shownProject: () => string | undefined
  keepProject: <T>(request: Promise<T>) => Promise<T>
  /** Says on the panel what went wrong with a start, for when the form is closed; null as a new one begins. */
  report: (problem: string | null) => void
}

/** Where the session starts, or null while that is not known, such as for a branch without a name. */
function targetOf({ projectId, workspaceId, branch }: NewSessionState): SessionTarget | null {
  if (workspaceId === NEW_BRANCH) {
    return branch.trim() ? { projectId, branch } : null
  }
  return workspaceId ? { workspaceId } : null
}

/** Whether Create has what it needs. */
export const canStart = (state: NewSessionState): boolean => Boolean(state.choices && state.agent && targetOf(state)) && !state.loading && !state.starting

export function newSessionStore({ orca, changed, shownProject, keepProject, report }: Options) {
  const state: NewSessionState = { choices: null, projectId: '', workspaceId: '', branch: '', agent: '', surface: 'chat', prompt: '', list: null, loading: false, starting: false, error: null }

  // Which load is the latest: an older answer would put the defaults back over what was picked since.
  let loads = 0

  function set(change: Partial<NewSessionState>): void {
    Object.assign(state, change)
    changed()
  }

  /** Loads the choices, and chooses the workspace in front and the default agent, as a chat. */
  async function load(): Promise<void> {
    if (state.starting) {
      return
    }
    const latest = ++loads
    set({ loading: true, list: null, surface: 'chat', error: null })
    try {
      const choices = await orca.plugin.request('session.choices', undefined, { timeoutMs: 20000 })
      if (latest !== loads) {
        return
      }
      const { projects, workspaceId, agent } = choices
      const project = projects.find((p) => p.workspaces.some((w) => w.id === workspaceId)) ?? projects.find((p) => p.id === shownProject()) ?? projects[0]
      const workspace = project?.workspaces.find((w) => w.id === workspaceId) ?? project?.workspaces[0]
      set({ choices, loading: false, projectId: project?.id ?? '', workspaceId: workspace?.id ?? '', agent: agent ?? '' })
    } catch {
      if (latest === loads) {
        set({ loading: false, error: 'Could not load your projects and agents.' })
      }
    }
  }

  /** Picks from the open list and closes it. Another project starts on its main checkout, unless the session gets a new branch and the project can have one. */
  function pick(id: string): void {
    const { list, projectId, workspaceId, choices } = state
    if (list === 'project' && id !== projectId) {
      const project = choices?.projects.find((p) => p.id === id)
      set({ list: null, projectId: id, workspaceId: workspaceId === NEW_BRANCH && !project?.folder ? NEW_BRANCH : (project?.workspaces[0]?.id ?? '') })
    } else {
      set({ list: null, ...(list === 'workspace' ? { workspaceId: id } : list === 'agent' ? { agent: id } : {}) })
    }
  }

  /** Starts the session and brings it to the front; false when it did not start. */
  async function start(): Promise<boolean> {
    const { agent, surface, prompt } = state
    const target = targetOf(state)
    if (!target || !canStart(state)) {
      return false
    }
    set({ starting: true, list: null, error: null })
    report(null)
    try {
      await keepProject(orca.plugin.request('session.start', { target, agent, surface, prompt }, { timeoutMs: 120000 }))
      // What was typed since is for the next session.
      set({ starting: false, branch: '', ...(state.prompt === prompt ? { prompt: '' } : {}) })
      return true
    } catch {
      // A start that timed out may still finish, and a second press would start another.
      const error = `Could not confirm the new session. Check Orca before trying again.${surface === 'chat' ? ' An agent that cannot open as a chat needs Terminal.' : ''}`
      set({ starting: false, error })
      report(error)
      return false
    }
  }

  return { state, set, load, pick, start }
}
