// The icon a person gave a project in Orca, from `orca project list --json`. A picture is left out of the
// project list, as several can be more than Orca lets one answer hold: the panel asks for each by itself.
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { MAX_PICTURE_BYTES } from './issues'
import type { ProjectIcon } from './protocol'

export type StoredIcon = { type?: unknown; name?: unknown; emoji?: unknown; text?: unknown; src?: unknown }

// Where Orca takes a picture from that is not stored in it: a GitHub avatar, or a website's icon.
const PICTURE_HOSTS = ['github.com', 'www.google.com']
const FETCH_TIMEOUT_MS = 10_000
const DAY_MS = 24 * 60 * 60 * 1000

const text = (value: unknown, longest: number): string | null => (typeof value === 'string' && value.trim() && value.trim().length <= longest ? value.trim() : null)

function pictureSource(icon: StoredIcon | null | undefined): string | null {
  const src = icon?.type === 'image' && typeof icon.src === 'string' ? icon.src : ''
  if (/^data:image\/(png|webp);base64,/i.test(src)) {
    return src
  }
  const url = URL.canParse(src) ? new URL(src) : null
  return url?.protocol === 'https:' && PICTURE_HOSTS.includes(url.host) ? url.href : null
}

// An avatar can change at the same address, so a picture kept by address gets a new version each day.
const pictureVersion = (source: string, now: number): string =>
  createHash('sha256').update(source.startsWith('data:') ? source : `${source} ${Math.floor(now / DAY_MS)}`).digest('hex').slice(0, 12)

/** The icon as the panel gets it, or null without one it can show. */
export function projectIcon(icon: StoredIcon | null | undefined, now = Date.now()): ProjectIcon | null {
  const symbol = icon?.type === 'lucide' && text(icon.name, 40)
  const emoji = icon?.type === 'emoji' && text(icon.emoji, 16)
  const letters = icon?.type === 'letters' && text(icon.text, 32)
  const picture = pictureSource(icon)
  return symbol ? { type: 'symbol', name: symbol }
    : emoji ? { type: 'emoji', emoji }
    : letters ? { type: 'letters', text: letters }
    : picture ? { type: 'picture', version: pictureVersion(picture, now) }
    : null
}

/** The project's picture as a data URL, downloaded when Orca keeps only its address; null when it is none. */
export async function readProjectPicture(icon: StoredIcon | null | undefined, download: typeof fetch = fetch): Promise<string | null> {
  const source = pictureSource(icon)
  if (!source || source.startsWith('data:')) {
    return source && source.length <= (MAX_PICTURE_BYTES * 4) / 3 ? source : null
  }
  const response = await download(source, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  const type = /^image\/(png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon)/.exec(response.headers.get('content-type') ?? '')?.[0]
  const bytes = response.ok && type ? Buffer.from(await response.arrayBuffer()) : null
  return bytes?.length && bytes.length <= MAX_PICTURE_BYTES ? `data:${type};base64,${bytes.toString('base64')}` : null
}
