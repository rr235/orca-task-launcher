// Starts an agent in an open workspace or on a new branch, through Orca's CLI, and lists what one can start in and with.
import { run } from './cli'
import { projectLooks } from './projects'
import type { ProjectLook, SessionChoices, SessionTarget, Surface } from './protocol'

// Starting an agent waits for Orca to open its chat or terminal.
const LAUNCH_TIMEOUT_MS = 60000
// A new branch also waits for its worktree.
const CREATE_TIMEOUT_MS = 110000

type Rows<Key extends string, Row> = { result?: { [K in Key]?: Row[] } }
type ProjectRow = { id?: string; displayName?: string; kind?: string }
type WorktreeRow = { id?: string; projectId?: string; displayName?: string; isMainWorktree?: boolean; isArchived?: boolean; isBare?: boolean; hostId?: string }
type AgentRow = { id?: string; name?: string; default?: boolean }
type PsRow = { worktreeId?: string; isActive?: boolean }

/** The projects with their workspaces on this computer, main checkout first, and the agents, from the CLI's JSON. */
export function sessionChoices(projectsJson: string, listJson: string, psJson: string, agentsJson: string, looks: ReadonlyMap<string, ProjectLook> = new Map()): SessionChoices {
  const projects = (JSON.parse(projectsJson) as Rows<'projects', ProjectRow>).result?.projects ?? []
  const worktrees = (JSON.parse(listJson) as Rows<'worktrees', WorktreeRow>).result?.worktrees ?? []
  const agents = (JSON.parse(agentsJson) as Rows<'agents', AgentRow>).result?.agents ?? []
  const open = worktrees
    .filter((row) => row.id && !row.isArchived && !row.isBare && (row.hostId ?? 'local') === 'local')
    .sort((a, b) => Number(Boolean(b.isMainWorktree)) - Number(Boolean(a.isMainWorktree)))
  return {
    projects: projects.flatMap(({ id, displayName, kind }) => {
      const workspaces = open.filter((row) => row.projectId === id).map((row) => ({ id: row.id as string, name: row.displayName?.trim() || 'main' }))
      return id && displayName?.trim() && workspaces.length ? [{ ...looks.get(id), id, name: displayName.trim(), ...(kind === 'folder' ? { folder: true as const } : {}), workspaces }] : []
    }),
    agents: agents.flatMap(({ id, name }) => (id ? [{ id, name: name || id }] : [])),
    workspaceId: (JSON.parse(psJson) as Rows<'worktrees', PsRow>).result?.worktrees?.find((row) => row.isActive)?.worktreeId ?? null,
    agent: agents.find((row) => row.default)?.id ?? agents[0]?.id ?? null
  }
}

export async function loadSessionChoices(log: (message: string) => void): Promise<SessionChoices> {
  const [projects, list, ps, agents, looks] = await Promise.all([
    run('orca', ['project', 'list', '--json']),
    run('orca', ['worktree', 'list', '--json']),
    run('orca', ['worktree', 'ps', '--json']),
    run('orca', ['agent', 'installed', '--json']),
    projectLooks(log)
  ])
  return sessionChoices(projects, list, ps, agents, looks)
}

/** The typed name as one Git takes for a branch, or an empty text when nothing of it is left. */
export const branchName = (typed: string): string =>
  typed.trim().replace(/[\s~^:?*[\]\\]+/g, '-').replace(/\.{2,}/g, '.').replace(/\/{2,}/g, '/').replace(/^[-/.]+|[-/.]+$/g, '')

type Launch = { target: SessionTarget; agent: string; surface: Surface; prompt: string }
/** Starts the agent and shows it, as a chat or in a terminal whatever Orca is set to for the agent. The branch starts from the project's default one. */
export function launchArgs({ target, agent, surface, prompt }: Launch): string[] {
  const session = ['--agent', agent, '--surface', surface, ...(prompt.trim() ? ['--prompt', prompt.trim()] : [])]
  if ('workspaceId' in target) {
    return ['agent', 'launch', '--worktree', `id:${target.workspaceId}`, ...session, '--focus', '--json']
  }
  const branch = branchName(target.branch)
  if (!branch) {
    throw new Error('The branch needs a name.')
  }
  return ['worktree', 'create', '--project', target.projectId, '--name', branch.replaceAll('/', '-'), '--branch', branch, '--no-parent', ...session, '--activate', '--json']
}

export const launchSession = async (input: Launch): Promise<string> => run('orca', launchArgs(input), 'branch' in input.target ? CREATE_TIMEOUT_MS : LAUNCH_TIMEOUT_MS)
