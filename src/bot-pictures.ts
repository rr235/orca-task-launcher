// The picture a person gave an Orca bot, and what its Soul says it is for. Orca's plugin API has neither, but Orca
// keeps them as `avatar.png` and `SOUL.md` in the bot's own folder, which `orca worktree ps` names. A bot on a
// built-in mascot has no picture file.
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_PICTURE_BYTES } from './issues'

const PICTURE = 'avatar.png'
const SOUL = 'SOUL.md'
const DESCRIPTION_LENGTH = 200

/** What changes when the bot's picture does, or null without one the panel can show. */
export async function pictureVersion(folder: string | null): Promise<string | null> {
  const file = folder ? await stat(join(folder, PICTURE)).catch(() => null) : null
  return file?.size && file.size <= MAX_PICTURE_BYTES ? `${Math.round(file.mtimeMs)}-${file.size}` : null
}

/** The bot's picture as a data URL, as the panel loads no file outside the plugin. */
export async function readPicture(folder: string | null): Promise<string | null> {
  return folder && (await pictureVersion(folder)) ? `data:image/png;base64,${await readFile(join(folder, PICTURE), 'base64')}` : null
}

/** The first line of the bot's Soul under its title, without its Markdown marks, or null without one. */
export async function readDescription(folder: string | null): Promise<string | null> {
  const soul = folder ? await readFile(join(folder, SOUL), 'utf8').catch(() => '') : ''
  const line = soul.split('\n').map((one) => one.trim()).find((one) => one && !one.startsWith('#'))
  return line?.replace(/^[-*>]\s+/, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '').slice(0, DESCRIPTION_LENGTH) || null
}
