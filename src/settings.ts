// Orca's default agent for new workspaces. Plugins have no host method for Orca's settings, so the
// worker reads them, read-only, where Orca keeps them: the active profile's `profile-state.db`, with
// the older `orca-data.json` as a fallback. When no default is set, Start uses the first agent that
// `orca agent installed` lists, or Claude when that list cannot be read.
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const FALLBACK_AGENT = 'claude'
const DEFAULT_PROFILE = 'local-default'
const SETTINGS_QUERY = "SELECT payload FROM profile_state_documents WHERE domain = 'settings'"

type Env = Record<string, string | undefined>
type SqliteModule = {
  DatabaseSync: new (path: string, options: { readOnly: boolean }) => {
    prepare(sql: string): { all(): unknown[] }
    close(): void
  }
}

const pathsFor = (platform: string) => (platform === 'win32' ? win32 : posix)

/** Installed workers live under userData/plugins/<key>/<hash>/src; dev folders use platform defaults. */
export function orcaDataDir(platform: string, env: Env, home: string, moduleFile?: string): string {
  const path = pathsFor(platform)
  if (moduleFile && path.isAbsolute(moduleFile)) {
    const versionDir = path.dirname(path.dirname(moduleFile))
    const pluginDir = path.dirname(versionDir)
    const pluginsDir = path.dirname(pluginDir)
    // The host strips APPDATA and XDG_CONFIG_HOME from workers, so prefer the install location.
    if (path.basename(pluginsDir) === 'plugins' && path.basename(pluginDir).endsWith('.task-launcher') &&
        /^(?:[0-9a-f]{32}|[0-9a-f]{64})$/.test(path.basename(versionDir))) {
      return path.dirname(pluginsDir)
    }
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'orca')
  }
  if (platform === 'win32') {
    return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'orca')
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'orca')
}

/** The active profile from `orca-profile-index.json`, or Orca's default profile. */
export function activeProfileId(indexJson: string | null, backupJson: string | null = null): string {
  for (const json of [indexJson, backupJson]) {
    try {
      const index = JSON.parse(json ?? '') as { activeProfileId?: unknown; profiles?: { id?: unknown }[] }
      const id = index.activeProfileId
      if (typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id) && index.profiles?.some((p) => p?.id === id)) {
        return id
      }
    } catch {
      // A torn primary can still have a valid recovery index.
    }
  }
  return DEFAULT_PROFILE
}

/**
 * `defaultTuiAgent` as Start uses it: `blank` means no agent and a set agent is used as is. Unset means
 * the first of `installed`, the agents installed and turned on, or Claude when that list could not be read.
 */
export function agentSetting(value: unknown, installed: readonly string[] | null = null): string | null {
  if (value === 'blank') {
    return null
  }
  if (typeof value === 'string' && value) {
    return value
  }
  return installed ? (installed[0] ?? null) : FALLBACK_AGENT
}

/** The agent ids in `orca agent installed --json`, in the order listed, or null when the output is not that list. */
export function installedAgents(json: string): string[] | null {
  try {
    const agents = (JSON.parse(json) as { result?: { agents?: unknown } }).result?.agents
    if (!Array.isArray(agents)) {
      return null
    }
    return agents.flatMap((agent: { id?: unknown } | null) => (typeof agent?.id === 'string' && agent.id ? [agent.id] : []))
  } catch {
    return null
  }
}

async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8')
  } catch {
    return null
  }
}

/** The rows `sql` finds in Orca's database `file`, which is opened read-only. */
export async function queryState(file: string, sql: string): Promise<unknown[]> {
  const { DatabaseSync } = (await import('node:sqlite' as string)) as SqliteModule
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare(sql).all()
  } finally {
    db.close()
  }
}

/** The folder of Orca's active profile. */
export async function profileDir(platform: string, env: Env, home: string): Promise<string> {
  const path = pathsFor(platform)
  const dataDir = orcaDataDir(platform, env, home, fileURLToPath(import.meta.url))
  const index = path.join(dataDir, 'orca-profile-index.json')
  return path.join(dataDir, 'profiles', activeProfileId(await readText(index), await readText(`${index}.bak`)))
}

/** `defaultTuiAgent` from the profile's settings database, or undefined when it cannot be read. */
async function fromProfileState(file: string): Promise<{ value: unknown } | undefined> {
  const [row] = (await queryState(file, SETTINGS_QUERY)) as { payload?: unknown }[]
  if (typeof row?.payload !== 'string') {
    return undefined
  }
  return { value: (JSON.parse(row.payload) as { defaultTuiAgent?: unknown }).defaultTuiAgent }
}

/** The agent Start launches, following Orca's default agent setting on every platform. */
export async function readDefaultAgent(
  log: (message: string) => void,
  installed: readonly string[] | null = null,
  platform: string = process.platform,
  env: Env = process.env,
  home: string = homedir()
): Promise<string | null> {
  const path = pathsFor(platform)
  const profile = await profileDir(platform, env, home)
  try {
    const setting = await fromProfileState(path.join(profile, 'profile-state.db'))
    if (setting) {
      return agentSetting(setting.value, installed)
    }
  } catch (error) {
    log(`could not read Orca settings: ${(error as Error).message}`)
  }
  const legacy = await readText(path.join(profile, 'orca-data.json'))
  if (legacy === null) {
    log('could not read Orca settings, so Start treats the default agent as unset')
    return agentSetting(undefined, installed)
  }
  try {
    return agentSetting((JSON.parse(legacy) as { settings?: { defaultTuiAgent?: unknown } }).settings?.defaultTuiAgent, installed)
  } catch {
    log('could not read Orca settings, so Start treats the default agent as unset')
    return agentSetting(undefined, installed)
  }
}
