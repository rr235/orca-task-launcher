// Orca projects backed by GitHub repos. Plugins have no host method for projects, so the worker
// asks the `orca` CLI. The answer is kept only briefly, so a new project icon or name soon shows.
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { run } from './cli'
import { projectIcon, type StoredIcon } from './project-icons'
import type { ProjectLook, ProjectRef } from './protocol'
import { profileDir, queryState } from './settings'

const CACHE_MS = 10 * 1000
const PICTURES_QUERY = `SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.repoIcon.src') AS src
  FROM profile_state_documents, json_each(payload) WHERE domain = 'projects' AND json_extract(value, '$.repoIcon.type') = 'image'`

export type Project = { id?: string; displayName?: string; badgeColor?: string; repoIcon?: StoredIcon | null; providerIdentity?: { owner?: string; repo?: string } }

let cache: { at: number; projects: ProjectRef[]; stored: Project[] } | null = null

export const projectsIn = (json: string): Project[] => (JSON.parse(json) as { result?: { projects?: Project[] } }).result?.projects ?? []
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

/**
 * The projects with their uploaded pictures. Newer versions of Orca's CLI leave those out, so they are read, read-only,
 * where Orca keeps its projects. One that cannot be read leaves its project without an icon.
 */
export async function withPictures(projects: Project[], log: (message: string) => void, platform: string = process.platform, env: Record<string, string | undefined> = process.env, home: string = homedir()): Promise<Project[]> {
  const lacksPicture = ({ repoIcon }: Project): boolean => repoIcon?.type === 'image' && !repoIcon.src
  if (!projects.some(lacksPicture)) {
    return projects
  }
  try {
    const rows = (await queryState(join(await profileDir(platform, env, home), 'profile-state.db'), PICTURES_QUERY)) as { id: string; src: string | null }[]
    const pictures = new Map(rows.map(({ id, src }) => [id, src]))
    return projects.map((project) => (lacksPicture(project) ? { ...project, repoIcon: { ...project.repoIcon, src: pictures.get(idOf(project)) } } : project))
  } catch (error) {
    log(`could not read the project pictures: ${(error as Error).message}`)
    return projects
  }
}

export async function listProjects(log: (message: string) => void, refresh = false): Promise<ProjectRef[]> {
  if (!refresh && cache && Date.now() - cache.at < CACHE_MS) {
    return cache.projects
  }
  try {
    const stored = await withPictures(projectsIn(await run('orca', ['project', 'list', '--json'])), log)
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
