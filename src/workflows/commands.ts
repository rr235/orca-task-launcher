// The `orca` CLI commands the workflows run, one function each. Lists answer the CLI's JSON as it is, for
// the lookups here and in terminals.ts to read.
import { run } from '../cli'
import { projectLook, type Project } from '../projects'
import type { WorkflowLayout, WorkflowProject } from '../protocol'
import { handleOf } from './terminals'

// Creating a terminal waits for Orca to open it.
const OPEN_TIMEOUT_MS = 30000

type ProjectRow = Project & { sourceRepoIds?: string[] }
type RepoRow = { id?: string; path?: string }
type PsRow = { agents?: { paneKey?: string | null }[] }

/** Every Orca project with its main checkout, in Orca's order, from `orca project list` and `orca repo list`. */
export function parseWorkflowProjects(projectsJson: string, reposJson: string): WorkflowProject[] {
  const projects = (JSON.parse(projectsJson) as { result?: { projects?: ProjectRow[] } }).result?.projects ?? []
  const repos = (JSON.parse(reposJson) as { result?: { repos?: RepoRow[] } }).result?.repos ?? []
  const paths = new Map(repos.map((repo) => [repo.id, repo.path]))
  return projects.flatMap((project) => {
    const name = project.displayName?.trim()
    return project.id && name ? [{ id: project.id, name, path: paths.get(project.sourceRepoIds?.[0]) ?? null, ...projectLook(project) }] : []
  })
}

export async function workflowProjects(): Promise<WorkflowProject[]> {
  const [projectsJson, reposJson] = await Promise.all([run('orca', ['project', 'list', '--json']), run('orca', ['repo', 'list', '--json'])])
  return parseWorkflowProjects(projectsJson, reposJson)
}

/** The panes agents run in, from `orca worktree ps --json`: Stop never closes an agent's terminal. */
export function agentPanes(psJson: string): Set<string> {
  const rows = (JSON.parse(psJson) as { result?: { worktrees?: PsRow[] } }).result?.worktrees ?? []
  return new Set(rows.flatMap((row) => (row.agents ?? []).flatMap((agent) => (agent.paneKey ? [agent.paneKey] : []))))
}

/** Every workspace with its agents, `orca worktree ps --json`. */
export const listWorkspaces = (): Promise<string> => run('orca', ['worktree', 'ps', '--json'])
export const listTerminals = (): Promise<string> => run('orca', ['terminal', 'list', '--json'])

/** Up to `limit` lines of a terminal's output, from `cursor` when given, else its tail. */
export const readTerminal = (terminal: string, limit: string, cursor?: string | null): Promise<string> =>
  run('orca', ['terminal', 'read', '--terminal', terminal, '--limit', limit, ...(cursor ? ['--cursor', cursor] : []), '--json'])

/** Shows the terminal in Orca's window. */
export const switchTerminal = async (terminal: string): Promise<void> => {
  await run('orca', ['terminal', 'switch', '--terminal', terminal, '--json'])
}

/** Types `text` into the terminal and presses Enter. */
export const sendToTerminal = async (terminal: string, text: string): Promise<void> => {
  await run('orca', ['terminal', 'send', '--terminal', terminal, '--text', text, '--enter', '--json'])
}

export const closeTerminal = async (terminal: string): Promise<void> => {
  await run('orca', ['terminal', 'close', '--terminal', terminal, '--json'])
}

/**
 * Opens a focused terminal titled `title` in the checkout at `path`, running `command`. Answers its
 * handle, and the CLI's output for a log when it holds none.
 */
export async function createTerminal(path: string, title: string, command: string): Promise<{ handle: string | null; output: string }> {
  const output = await run('orca', ['terminal', 'create', '--worktree', `path:${path}`, '--title', title, '--command', command, '--focus', '--json'], OPEN_TIMEOUT_MS)
  return { handle: handleOf(output), output }
}

/**
 * Opens a terminal running `command` in the tab of `beside`, in the same checkout, and shows it.
 * Orca names a split by its divider: `vertical` puts the panes side by side.
 */
export async function splitTerminal(beside: string, layout: WorkflowLayout, command: string): Promise<{ handle: string | null; output: string }> {
  const direction = layout === 'stacked' ? 'horizontal' : 'vertical'
  const output = await run('orca', ['terminal', 'split', '--terminal', beside, '--direction', direction, '--command', command, '--json'], OPEN_TIMEOUT_MS)
  return { handle: handleOf(output), output }
}

/** Titles one pane, so the terminals of a shared tab are told apart. */
export const titlePane = async (terminal: string, title: string): Promise<void> => {
  await run('orca', ['terminal', 'set-pane-title', '--terminal', terminal, '--title', title, '--json'])
}
