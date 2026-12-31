import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { pictureVersion, readDescription, readPicture } from './bot-pictures'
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

test('a bot is described by the first line of its Soul under the title', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'bot-'))
  const described = async (soul: string) => {
    await writeFile(join(folder, 'SOUL.md'), soul)
    return readDescription(folder)
  }
  try {
    assert.equal(await readDescription(null), null)
    assert.equal(await readDescription(folder), null, 'without a Soul')
    assert.equal(await described('# Helper\r\n\r\nCleans up the copy.\r\n\r\n## Never\r\n'), 'Cleans up the copy.')
    assert.equal(await described('- Runs **every** `check` of [the repo](https://example.com)'), 'Runs every check of the repo')
    assert.equal(await described('# Helper\n'), null)
    assert.equal((await described('x'.repeat(500)))?.length, 200)
  } finally {
    await rm(folder, { recursive: true })
  }
})
