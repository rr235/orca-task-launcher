// The picture a person gave an Orca bot. Orca's plugin API has none, but Orca keeps it as `avatar.png` in the
// bot's own folder, which `orca worktree ps` names. A bot on a built-in mascot has no such file.
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

const PICTURE = 'avatar.png'
// Orca refuses an answer to the panel over 1 MiB, and base64 takes 4 characters for every 3 bytes.
export const MAX_PICTURE_BYTES = 785_000

/** What changes when the bot's picture does, or null without one the panel can show. */
export async function pictureVersion(folder: string | null): Promise<string | null> {
  const file = folder ? await stat(join(folder, PICTURE)).catch(() => null) : null
  return file?.isFile() && file.size && file.size <= MAX_PICTURE_BYTES ? `${Math.round(file.mtimeMs)}-${file.size}` : null
}

/** The bot's picture as a data URL, as the panel loads no file outside the plugin. */
export async function readPicture(folder: string | null): Promise<string | null> {
  return folder && (await pictureVersion(folder)) ? `data:image/png;base64,${await readFile(join(folder, PICTURE), 'base64')}` : null
}
