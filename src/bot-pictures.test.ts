import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { MAX_PICTURE_BYTES, pictureVersion, readPicture } from './bot-pictures'

test('a bot has a picture only when its folder holds one that fits an answer, and a new one has a new version', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'bot-'))
  const file = join(folder, 'avatar.png')
  try {
    assert.deepEqual([await pictureVersion(null), await readPicture(null), await pictureVersion(folder), await readPicture(folder)], [null, null, null, null])
    await writeFile(file, 'one')
    const first = await pictureVersion(folder)
    assert.ok(first)
    assert.equal(await readPicture(folder), 'data:image/png;base64,b25l')
    await writeFile(file, 'another')
    assert.notEqual(await pictureVersion(folder), first)
    await writeFile(file, 'x'.repeat(MAX_PICTURE_BYTES))
    assert.ok(JSON.stringify(await readPicture(folder)).length < 1024 * 1024)
    await writeFile(file, 'x'.repeat(MAX_PICTURE_BYTES + 1))
    assert.deepEqual([await pictureVersion(folder), await readPicture(folder)], [null, null])
    await rm(file)
    await mkdir(file)
    assert.equal(await pictureVersion(folder), null)
  } finally {
    await rm(folder, { recursive: true })
  }
})
