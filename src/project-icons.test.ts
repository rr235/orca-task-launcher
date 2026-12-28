import { assert, test } from 'orca/testing'
import { projectIcon, readProjectPicture } from './project-icons'
import { parseProjectList } from './projects'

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
