// The panel <-> worker contract and the stored template shape, read by both sides.

/** The icon the project has in Orca. `version` changes when the picture does; `project.picture` has the picture itself. */
export type ProjectIcon = { type: 'symbol'; name: string } | { type: 'emoji'; emoji: string } | { type: 'letters'; text: string } | { type: 'picture'; version: string }
/** An Orca project backed by a GitHub repo: `id` is Orca's project id, `repo` is `owner/name`. */
export type ProjectRef = { id: string; repo: string; name: string; /** The project's colour in Orca, as `#rrggbb`. */ color?: string; icon?: ProjectIcon }
/** A stored per-project template; matched by `repo`, so renaming the project in Orca keeps it. */
export type ProjectTemplate = { repo: string; name: string; template: string }
export type Templates = { default: string; projects: ProjectTemplate[] }

export const TEMPLATES_KEY = 'templates'
export const DEFAULT_TEMPLATES: Templates = { default: 'Complete {{issue_url}}', projects: [] }

/** An open GitHub issue, from the repo alone. */
export type Issue = {
  number: number
  title: string
  url: string
  labels: string[]
  assignees: string[]
  author: string | null
  milestone: string | null
  type: string | null
}
/** What the owner's GitHub project boards add to the issues: optional, loaded after them. */
export type BoardFields = {
  /** The boards' own fields, such as Status and Size, in board order. */
  fields: string[]
  /** The boards' Status options, in board order. */
  states: string[]
  /** Each issue's values on the boards, by issue number and field name. */
  values: Record<number, Record<string, string>>
  /** The values of the oldest issues are left out: past the page limit, the deadline or the answer size. */
  truncated?: boolean
}
/**
 * An agent session: `key` is its Orca pane, `title` its name as Orca shows it, `chat` whether it runs in a chat tab,
 * `working` whether the agent is mid-turn, and `subagents` the sessions it started that are still working.
 */
export type AgentSession = {
  key: string
  title: string
  agent: string | null
  chat: boolean
  working: boolean
  /** Missing in lists cached before subagents were tracked. */
  subagents?: AgentSession[]
}
/** The Orca worktree already linked to an issue, its branch, and the agent sessions running in it. */
export type Session = {
  worktreeId: string
  name: string
  branch: string | null
  agents: AgentSession[]
  /** Includes working descendants whose parent rows are hidden. Missing in older cached lists. */
  working?: boolean
  /** A working session's pane, including one hidden beneath a waiting parent, or null when none is open. Missing in older cached lists. */
  workingKey?: string | null
}

/** What the panel shows: the chosen project, by default the focused workspace's, its open issues and their worktrees. */
export type IssueList =
  | { kind: 'no-project' }
  /** The issues could not load; `message` says why and what to do. */
  | { kind: 'error'; message: string }
  | {
      kind: 'ready'
      project: ProjectRef
      issues: Issue[]
      sessions: Record<number, Session>
      /** The GitHub login `gh` is signed in as, for "Assigned to me". */
      viewer: string | null
      /** The repo has more open issues than the worker loads; the oldest are left out. Unset in older caches. */
      truncated?: boolean
      /** Panel only: the cached first issues of a longer list, shown while the full list loads. */
      partial?: boolean
    }

declare module 'orca' {
  interface PluginRequests {
    /**
     * The project of the worktree selected in the sidebar, fast: no GitHub call. `sessions` are the issue
     * sessions of `projectId`, the project the panel shows, or of the selected project without one.
     */
    'project.active': { input: { projectId?: string }; output: { project: ProjectRef | null; sessions: Record<number, Session> } }
    /** The Orca projects backed by GitHub repos, for the project dropdown, in Orca's order. */
    'projects.list': { output: ProjectRef[] }
    /** The picture a project has as its icon in Orca, as a data URL; null without one. */
    'project.picture': { input: { projectId: string }; output: string | null }
    /** The issue list for a project. */
    'issues.load': { input: { projectId: string }; output: IssueList }
    /** The repo's GitHub project board fields; rejects when the board query fails. */
    'boardFields.load': { input: { repo: string }; output: BoardFields }
    /** Creates a worktree for the issue and starts the default agent on the rendered template. */
    'issue.start': { input: { projectId: string; repo: string; issue: Issue }; output: null }
    /** Shows the worktree, then brings the session's tab to the front where Orca allows it. */
    'session.focus': { input: { worktreeId: string; key: string }; output: null }
    /** The plugin's version from its manifest; null when it cannot be read. */
    'plugin.version': { output: string | null }
  }
}
