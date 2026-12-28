import { assert, test } from 'orca/testing'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openTabCounts } from './open-tabs'

test('the open tabs of each workspace are counted from the saved state of Orca, and none are when it has no such list', async () => {
  const home = mkdtempSync(join(tmpdir(), 'task-launcher-'))
  try {
    const profile = join(home, 'Library', 'Application Support', 'orca', 'profiles', 'local-default')
    const counts = () => openTabCounts('darwin', {}, home)
    assert.equal((await counts()).size, 0)
    mkdirSync(profile, { recursive: true })
    const db = new DatabaseSync(join(profile, 'profile-state.db'))
    assert.equal((await counts()).size, 0)
    db.exec('CREATE TABLE profile_state_document_parts (domain TEXT NOT NULL, part_key TEXT NOT NULL, payload TEXT NOT NULL)')
    const add = (domain: string, key: string[], payload: unknown) => db.prepare('INSERT INTO profile_state_document_parts VALUES (?, ?, ?)').run(domain, JSON.stringify(key), JSON.stringify(payload))
    add('workspaceSession', ['unifiedTabs', 'r1::/web'], [{ contentType: 'agent-session' }, { contentType: 'editor' }, { contentType: 'browser' }])
    add('workspaceSession', ['unifiedTabs', 'folder:1'], [])
    add('workspaceSession', ['tabGroups', 'folder:2'], [{}])
    add('worktreeMeta', ['folder:3'], {})
    db.close()
    assert.deepEqual([...(await counts())], [['r1::/web', 3], ['folder:1', 0]])
    writeFileSync(join(profile, 'profile-state.db'), 'not sqlite')
    assert.equal((await counts()).size, 0)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
