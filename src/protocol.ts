// The panel <-> worker contract and the stored template shape, read by both sides.

import type { FeedbackType, FeedbackValues } from './feedback-forms'
import type { Tone } from './tones'

/** The icon the project has in Orca. `version` changes when the picture does, and daily for one kept by address; `project.picture` has the picture itself. */
export type ProjectIcon = { type: 'symbol'; name: string } | { type: 'emoji'; emoji: string } | { type: 'letters'; text: string } | { type: 'picture'; version: string }
/** An Orca project backed by a GitHub repo: `id` is Orca's project id, `repo` is `owner/name`. */
export type ProjectRef = { id: string; repo: string; name: string; /** The project's colour in Orca, as `#rrggbb`. */ color?: string; icon?: ProjectIcon }
/** How Orca shows a project, on GitHub or not. */
export type ProjectLook = Pick<ProjectRef, 'id' | 'color' | 'icon'>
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
 * `working` whether the agent is mid-turn, `waiting` whether it needs the person, such as for a permission, and
 * `subagents` the sessions it started that still do either.
 */
export type AgentSession = {
  key: string
  title: string
  agent: string | null
  chat: boolean
  working: boolean
  waiting?: boolean
  /** Whether it finished or asked something the person has not opened yet; never while it works. */
  unread?: true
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

/** Any agent session open in Orca, with its workspace and project, whether an issue started it or not. */
export type OpenSession = {
  key: string
  worktreeId: string
  title: string
  agent: string | null
  state: 'working' | 'waiting' | 'idle'
  /** Whether it finished or asked something the person has not opened yet; never while it works. */
  unread?: true
  /** The sessions it started that still work or wait for the person. */
  subagents: AgentSession[]
  workspace: string
  branch: string | null
  /** The project's name, or that of the workspace's group, for a folder outside any project. */
  project: string
  /** That project's icon in Orca. Missing for a folder outside any project, and in older caches. */
  projectLook?: ProjectLook
  /** The GitHub issue its worktree is linked to. */
  issue: number | null
  /** Whether it is the own session of one of Orca's bots; a fork of one is a session like any other. */
  bot: boolean
  /** Whether it was forked from another session, whose name it keeps. */
  forked?: true
  /** Whether opening it can land on another tab: a chat Orca cannot focus, in a workspace with more tabs open. */
  otherTabs: boolean
}

/** How a session opens in Orca. */
export type Surface = 'chat' | 'terminal'
/** Where a new session starts: an open workspace, or a new branch of the project in a workspace of its own. */
export type SessionTarget = { workspaceId: string } | { projectId: string; branch: string }
/** What a new session can start in and with; `workspaceId` is the workspace in front in Orca, `agent` its default agent. */
export type SessionChoices = {
  projects: (ProjectLook & { name: string; /** A folder without Git, so without branches. */ folder?: true; workspaces: { id: string; name: string }[] })[]
  agents: { id: string; name: string }[]
  workspaceId: string | null
  agent: string | null
}

/** One of Orca's bots, by its own workspace. */
export type Bot = {
  worktreeId: string
  name: string
  /** Changes when its picture does; null for a bot without one. */
  picture: string | null
  /** The first line of its Soul, null without one. Missing in older caches. */
  description?: string | null
  /** Whether its workspace is unread in Orca, which holds with no session open. */
  unread?: true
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

/** How a workflow's terminal joins the tab its project's workflows share: to the right of the last one, or below it. */
export type WorkflowLayout = 'side-by-side' | 'stacked'

/**
 * A saved workflow, a command in the panel: `steps`, commands run in order in one terminal at `path`, the main checkout of the
 * Orca project `projectId`, each after the one before succeeds. `url` is the address its server printed
 * when it last started, or the one typed (`urlTyped`), null until it is known.
 */
export type Workflow = {
  id: string
  name: string
  steps: string[]
  projectId: string
  path: string
  url: string | null
  /** The person typed `url`: a start never replaces it with a printed one. */
  urlTyped?: boolean
  /** The colour of its terminal icon; gray without one. */
  color?: Tone
  /** Stored only when `stacked`: without it, the terminal opens side by side. */
  layout?: WorkflowLayout
  /** Stored only when true: the terminal opens in a tab of its own, and `layout` waits unused. */
  newTab?: boolean
}
/**
 * What the panel sends to add (no `id`) or change a workflow. `url` set (even empty) replaces the address:
 * empty means read it from the output at the next Run. Without
 * `color`, `layout` or `newTab` it stays as it is.
 */
export type WorkflowInput = { id?: string; name: string; steps: string[]; projectId: string; url?: string; color?: Tone; layout?: WorkflowLayout; newTab?: boolean }
/** A workflow as the panel lists it: whether it runs (`up`), and the open terminal it is watched in. */
export type WorkflowStatus = Omit<Workflow, 'path' | 'urlTyped'> & { up: boolean; terminal: string | null }
/** An Orca project, on GitHub or not, and its main checkout, which a workflow runs in; null when there is none here. */
export type WorkflowProject = { id: string; name: string; path: string | null } & Omit<ProjectLook, 'id'>
export type WorkflowList = { workflows: WorkflowStatus[]; projects: WorkflowProject[] }

/** Who a bug report or feature request would be posted as, or why it cannot be, and the versions sent with it, by field id. */
export type FeedbackAbout = { account: { login: string } | { problem: string }; values: FeedbackValues }
/** What came of posting one. `unconfirmed` means GitHub can have created the issue without saying so. */
export type FeedbackAnswer = { kind: 'created'; number: number; url: string } | { kind: 'failed'; message: string } | { kind: 'unconfirmed' }

declare module 'orca' {
  interface PluginRequests {
    /**
     * The project of the worktree selected in the sidebar, fast: no GitHub call. `sessions` are the issue
     * sessions of `projectId`, the project the panel shows, or of the selected project without one, and
     * `open` is every agent session open in Orca, in any project.
     */
    'project.active': { input: { projectId?: string }; output: { project: ProjectRef | null; sessions: Record<number, Session>; open: OpenSession[]; bots: Bot[] } }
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
    'session.choices': { output: SessionChoices }
    /** Starts an agent there, on `prompt` unless it is blank, and brings it to the front. Rejects for an agent that cannot open as a chat. */
    'session.start': { input: { target: SessionTarget; agent: string; surface: Surface; prompt: string }; output: null }
    /** Gives the session a name of the person's in Orca, which its tab and sidebar show too. */
    'session.rename': { input: { worktreeId: string; key: string; name: string }; output: null }
    /** The bot's picture as a data URL, or null without one. */
    'bot.picture': { input: { worktreeId: string }; output: string | null }
    /** The workflows with their run states, and the projects one can run in. */
    'workflows.load': { output: WorkflowList }
    /** Runs the workflow in its open terminal, else in a new one; when it already runs, shows its terminal. */
    'workflow.start': { input: { id: string }; output: null }
    /** Shows the workflow's open terminal, and never runs its command. */
    'workflow.show': { input: { id: string }; output: null }
    /** Closes the workflow's terminal. */
    'workflow.stop': { input: { id: string }; output: null }
    /** Adds a workflow, or changes the one with this `id`. While it runs, its steps and project stay. */
    'workflow.save': { input: WorkflowInput; output: null }
    /** Removes a workflow that does not run. */
    'workflow.delete': { input: { id: string }; output: null }
    'workflows.reorder': { input: { ids: string[] }; output: null }
    'feedback.about': { output: FeedbackAbout }
    /** Posts the form as a public issue of the plugin's own repo, as the account `gh` is signed in to. */
    'feedback.send': { input: { type: FeedbackType; values: FeedbackValues }; output: FeedbackAnswer }
    /** Whether the account `gh` is signed in to starred the plugin's own repo. */
    'star.given': { output: boolean }
    /** Stars it as that account, and gives what went wrong, or null. */
    'star.add': { output: string | null }
  }
}
