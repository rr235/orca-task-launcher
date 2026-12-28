import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { pictureVersion, readPicture } from './bot-pictures'
import { MAX_PICTURE_BYTES } from './issues'

test('a bot has a picture only when its folder holds one that fits an answer, and a new one has a new version', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'bot-'))
  const file = join(folder, 'avatar.png')
  try {
    assert.equal(await readPicture(folder), null)
    await writeFile(file, 'one')
    const first = await pictureVersion(folder)
    assert.equal(await readPicture(folder), 'data:image/png;base64,b25l')
    await writeFile(file, 'another')
    assert.notEqual(await pictureVersion(folder), first)
    await writeFile(file, 'x'.repeat(MAX_PICTURE_BYTES + 1))
    assert.equal(await readPicture(folder), null)
  } finally {
    await rm(folder, { recursive: true })
  }
})
