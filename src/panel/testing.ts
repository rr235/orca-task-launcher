// What the panel's tests share: made-up issues, a worker that answers with them, and the panel's kept values.
import { NO_BOARDS } from '../issues'
import type { BoardFields, Issue, IssueList, OpenSession, ProjectRef, Session } from '../protocol'
import { createStore, type Deps, type Store } from './store'

export const WEB: ProjectRef = { id: 'github:acme/web', repo: 'acme/web', name: 'Web', color: '#f6c945' }
export const API: ProjectRef = { id: 'github:acme/api', repo: 'acme/api', name: 'API' }

export const issue = (number: number, change: Partial<Issue> = {}): Issue => ({
  number,
  title: `Issue ${number}`,
  url: `https://github.com/acme/web/issues/${number}`,
  labels: [],
  assignees: [],
  author: 'octocat',
  milestone: null,
  type: null,
  ...change
})
export const ISSUES = [
  issue(3, { title: 'Settings - Dark mode - A toggle switches the theme', labels: ['ui', 'app:web', 'a11y'], assignees: ['octocat'], type: 'Feature' }),
  issue(2, { title: 'fix: the picker on Safari', labels: ['bug'], type: 'Task' }),
  issue(1, { title: 'Write the guide' })
]
export const BOARD: BoardFields = {
  fields: ['Status', 'Size'],
  states: ['Backlog', 'Ready', 'In progress'],
  values: { 3: { Status: 'Backlog', Size: 'L' }, 2: { Status: 'In progress', Size: 'XS' } }
}
export const SESSION: Session = {
  worktreeId: 'web::/w/issue-2',
  name: 'issue-2',
  branch: 'issue-2',
  agents: [{ key: 'tab:leaf', title: 'Fix the picker', agent: 'claude', chat: false, working: true }]
}
export const openSession = (key: string, change: Partial<OpenSession> = {}): OpenSession => ({
  key,
  worktreeId: 'web::/w/main',
  title: `Session ${key}`,
  agent: 'claude',
  state: 'idle',
  subagents: [],
  otherTabs: false,
  workspace: 'main',
  branch: 'main',
  project: 'Web',
  issue: null,
  bot: false,
  ...change
})
export const ready = (change: Partial<Extract<IssueList, { kind: 'ready' }>> = {}): Extract<IssueList, { kind: 'ready' }> => ({ kind: 'ready', project: WEB, issues: ISSUES, sessions: {}, viewer: 'octocat', ...change })

type Answers = Record<string, (input: never) => unknown>
export type Panel = { store: Store; calls: [string, unknown][]; answers: Answers; kept: Map<string, unknown>; stored: Map<string, unknown>; emit: () => void; stop: () => void }

/** Opens the panel's store as Orca does: the first `workspace.changed` makes the first load. */
export function openStore(answers: Answers = {}, kept = new Map<string, unknown>(), stored = new Map<string, unknown>()): Panel {
  const calls: [string, unknown][] = []
  const all: Answers = {
    'project.active': () => ({ project: WEB, sessions: {}, open: [], bots: [] }),
    'projects.list': () => [API, WEB],
    'issues.load': () => ready(),
    'boardFields.load': () => BOARD,
    'issue.start': () => null,
    'session.focus': () => null,
    'session.rename': () => null,
    'session.choices': () => ({ projects: [], agents: [], workspaceId: null, agent: null }),
    'session.start': () => null,
    'bot.picture': () => null,
    'project.picture': () => null,
    'feedback.about': () => ({ account: { login: 'octocat' }, values: { version: '1.2.3', 'orca-version': '1.4.323', os: 'macOS 27.0.1' } }),
    'feedback.send': () => ({ kind: 'created', number: 64, url: 'https://github.com/rr235/orca-task-radar/issues/64' }),
    'star.given': () => true,
    'star.add': () => null,
    'workflows.load': () => ({ workflows: [], projects: [] }),
    ...answers
  }
  let emit = () => {}
  const orca = {
    plugin: {
      request: async (name: string, input: unknown) => {
        calls.push([name, input])
        return structuredClone(await all[name]!(input as never))
      }
    },
    storage: {
      get: async (key: string) => stored.get(key) ?? null,
      set: async (key: string, value: unknown) => {
        calls.push(['storage.set', value])
        stored.set(key, value)
      },
      onDidChange: () => ({ dispose: () => {} })
    },
    on: (_: string, handler: () => void) => {
      emit = handler
      return { dispose: () => {} }
    }
  } as unknown as Deps['orca']
  const store = createStore({ orca, local: { get: (key) => structuredClone(kept.get(key) ?? null), set: (key, value) => void kept.set(key, structuredClone(value)) }, changed: () => {}, thumbnail: async (url) => `small ${url}` })
  const stop = store.run()
  emit()
  return { store, calls, answers: all, kept, stored, emit: () => emit(), stop }
}

/** Lets every request that can answer do so. */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))

/** A promise the test settles, to hold a request open. */
export function held<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
export { NO_BOARDS }
