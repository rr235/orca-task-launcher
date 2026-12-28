// How many tabs each workspace has open: chats, terminals, files and browser pages. Orca's CLI lists only
// chats and terminals, so the worker reads the number, read-only, where Orca keeps its tabs. Only the
// number leaves the database, never a tab's name, file or address.
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { profileDir, queryState } from './settings'

const TABS_QUERY = `SELECT json_extract(part_key, '$[1]') AS worktreeId, json_array_length(payload) AS tabs
  FROM profile_state_document_parts WHERE domain = 'workspaceSession' AND json_extract(part_key, '$[0]') = 'unifiedTabs'`

/** The number of open tabs by workspace; empty when this Orca keeps them elsewhere. */
export async function openTabCounts(platform: string = process.platform, env: Record<string, string | undefined> = process.env, home: string = homedir()): Promise<Map<string, number>> {
  try {
    const rows = (await queryState(join(await profileDir(platform, env, home), 'profile-state.db'), TABS_QUERY)) as { worktreeId: string; tabs: number }[]
    return new Map(rows.map(({ worktreeId, tabs }) => [worktreeId, tabs]))
  } catch {
    return new Map()
  }
}
