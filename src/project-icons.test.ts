import { assert, test } from 'orca/testing'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { projectIcon, readProjectPicture } from './project-icons'
import { parseProjectList, projectsIn, withPictures } from './projects'

const AVATAR = { type: 'image', src: 'https://github.com/acme.png?size=64' }
const UPLOAD = { type: 'image', src: 'data:image/png;base64,b25l' }

test('reads each type of icon Orca stores, and a new picture has a new version', () => {
  assert.deepEqual(projectIcon({ type: 'lucide', name: 'Box' }), { type: 'symbol', name: 'Box' })
  assert.deepEqual(projectIcon({ type: 'emoji', emoji: '🚀' }), { type: 'emoji', emoji: '🚀' })
  assert.deepEqual(projectIcon({ type: 'letters', text: 'TL' }), { type: 'letters', text: 'TL' })
  assert.equal(projectIcon(AVATAR)?.type, 'picture')
  assert.notDeepEqual(projectIcon(AVATAR, 0), projectIcon(AVATAR, 24 * 60 * 60 * 1000), 'an avatar can change at the same address')
  assert.deepEqual(projectIcon(UPLOAD, 0), projectIcon(UPLOAD, 24 * 60 * 60 * 1000))
  for (const icon of [null, undefined, {}, { type: 'lucide', name: 3 }, { type: 'image', src: 'http://github.com/a.png' }, { type: 'image', src: 'https://example.com/a.png' }]) {
    assert.equal(projectIcon(icon), null)
  }
  const json = JSON.stringify({ result: { projects: [{ displayName: 'Web', repoIcon: UPLOAD, providerIdentity: { owner: 'acme', repo: 'web' } }] } })
  assert.equal(parseProjectList(json)[0]?.icon?.type, 'picture')
  assert.equal(JSON.stringify(parseProjectList(json)).includes('b25l'), false, 'the picture itself is asked for separately')
})

test('a stored picture is passed on, and an avatar is downloaded only when it is an image', async () => {
  const answer = (type: string, status = 200) => async () => new Response('one', { status, headers: { 'content-type': type } })
  const never = async () => Promise.reject(new Error('downloaded'))
  assert.equal(await readProjectPicture(UPLOAD, never), UPLOAD.src)
  assert.equal(await readProjectPicture({ type: 'image', src: 'https://example.com/a.png' }, never), null)
  assert.equal(await readProjectPicture(AVATAR, answer('image/png')), 'data:image/png;base64,b25l')
  assert.equal(await readProjectPicture(AVATAR, answer('text/html')), null)
  assert.equal(await readProjectPicture(AVATAR, answer('image/png', 404)), null)
})

test('an uploaded picture the CLI leaves out is read from where Orca keeps its projects', async () => {
  const home = mkdtempSync(join(tmpdir(), 'task-launcher-'))
  const json = JSON.stringify({ result: { projects: [
    { id: 'github:acme/web', repoIcon: { type: 'image', source: 'upload', label: 'logo.png' } },
    { id: 'github:acme/new', repoIcon: { type: 'image', source: 'upload', label: 'new.png' } },
    { id: 'github:acme/api', repoIcon: { type: 'lucide', name: 'Box' } }
  ] } })
  const icons = async (log: (message: string) => void) => (await withPictures(projectsIn(json), log, 'darwin', {}, home)).map(({ repoIcon }) => projectIcon(repoIcon)?.type ?? null)
  try {
    const logged: string[] = []
    assert.deepEqual(await icons((message) => logged.push(message)), [null, null, 'symbol'], 'the list still loads without the database')
    assert.equal(logged.length, 1)
    const profile = join(home, 'Library', 'Application Support', 'orca', 'profiles', 'local-default')
    mkdirSync(profile, { recursive: true })
    const db = new DatabaseSync(join(profile, 'profile-state.db'))
    db.exec('CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT)')
    db.prepare("INSERT INTO profile_state_documents VALUES ('projects', ?)").run(JSON.stringify([{ id: 'github:acme/web', repoIcon: UPLOAD }, { id: 'github:acme/api', repoIcon: { type: 'lucide', name: 'Box' } }]))
    db.close()
    assert.deepEqual(await icons(() => assert.fail('the database can be read')), ['picture', null, 'symbol'])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
