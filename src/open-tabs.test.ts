import { assert, test } from 'orca/testing'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openTabCounts } from './open-tabs'

test('no open tabs are counted when Orca keeps none or they cannot be read', async () => {
  const home = mkdtempSync(join(tmpdir(), 'task-launcher-'))
  try {
    assert.equal((await openTabCounts('darwin', {}, home)).size, 0)
    const profile = join(home, 'Library', 'Application Support', 'orca', 'profiles', 'local-default')
    mkdirSync(profile, { recursive: true })
    writeFileSync(join(profile, 'profile-state.db'), 'not sqlite')
    assert.equal((await openTabCounts('darwin', {}, home)).size, 0)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
