// Orca projects backed by GitHub repos. Plugins have no host method for projects, so the worker
// asks the `orca` CLI. The answer is kept only briefly, so a new project icon or name soon shows.
import { run } from './cli'
import { projectIcon, type StoredIcon } from './project-icons'
import type { ProjectLook, ProjectRef } from './protocol'

const CACHE_MS = 10 * 1000

export type Project = { id?: string; displayName?: string; badgeColor?: string; repoIcon?: StoredIcon | null; providerIdentity?: { owner?: string; repo?: string } }

let cache: { at: number; projects: ProjectRef[]; stored: Project[] } | null = null

const projectsIn = (json: string): Project[] => (JSON.parse(json) as { result?: { projects?: Project[] } }).result?.projects ?? []
/** A project's colour and icon in Orca, without those it does not have. */
function projectLook({ badgeColor, repoIcon }: Pick<Project, 'badgeColor' | 'repoIcon'>): Pick<ProjectRef, 'color' | 'icon'> {
  const icon = projectIcon(repoIcon)
  return { ...(/^#[0-9a-f]{6}$/i.test(badgeColor ?? '') ? { color: badgeColor } : {}), ...(icon ? { icon } : {}) }
}
const idOf = ({ id, providerIdentity }: Project): string => id ?? `github:${providerIdentity?.owner}/${providerIdentity?.repo}`

/** GitHub-backed projects from `orca project list --json`, in Orca's order. */
export const parseProjectList = (json: string): ProjectRef[] => projectRefs(projectsIn(json))

function projectRefs(projects: Project[]): ProjectRef[] {
  return projects.flatMap((project) => {
    const { owner, repo } = project.providerIdentity ?? {}
    return owner && repo && project.displayName
      ? [{ id: idOf(project), repo: `${owner}/${repo}`, name: project.displayName, ...projectLook(project) }]
      : []
  })
}

export async function listProjects(log: (message: string) => void, refresh = false): Promise<ProjectRef[]> {
  if (!refresh && cache && Date.now() - cache.at < CACHE_MS) {
    return cache.projects
  }
  try {
    const stored = projectsIn(await run('orca', ['project', 'list', '--json']))
    cache = { at: Date.now(), projects: projectRefs(stored), stored }
    return cache.projects
  } catch (error) {
    log(`could not read Orca projects: ${(error as Error).message}`)
    throw new Error('Could not read your Orca projects.')
  }
}

/** How Orca shows every project, on GitHub or not, by project id; as last known when Orca cannot list them. */
export async function projectLooks(log: (message: string) => void): Promise<Map<string, ProjectLook>> {
  await listProjects(log).catch(() => undefined)
  return new Map((cache?.stored ?? []).map((project) => [idOf(project), { id: idOf(project), ...projectLook(project) }]))
}

/** The icon Orca stores for a project, its picture included. */
export async function storedIcon(projectId: string, log: (message: string) => void): Promise<StoredIcon | null> {
  await listProjects(log)
  return cache?.stored.find((project) => idOf(project) === projectId)?.repoIcon ?? null
}
