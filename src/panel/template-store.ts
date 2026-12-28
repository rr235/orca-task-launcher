// The prompt templates: those stored, with the edits not saved yet over them.
import type { OrcaFrameApi } from 'orca/frame'
import { DEFAULT_TEMPLATES, TEMPLATES_KEY, type ProjectRef, type ProjectTemplate, type Templates } from '../protocol'
import { readTemplates } from '../rewrite'
import type { LocalStore } from './store'

const SAVE_DELAY_MS = 600
// Edits not saved yet: Orca can close the page before their save goes out.
const UNSAVED_KEY = 'unsavedTemplates'
export const sameRepo = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** The stored templates with each edit in place of its project's own. */
const withEdits = (stored: Templates, edits: ProjectTemplate[]): Templates => ({
  ...stored,
  projects: [...stored.projects.filter((p) => !edits.some((e) => sameRepo(e.repo, p.repo))), ...edits]
})

type TemplateDeps = {
  orca: Pick<OrcaFrameApi, 'storage'>
  local: LocalStore
  show: (templates: Templates) => void
  /** Says that a save failed; the edit waits for the next one. */
  failed: () => void
}

export function templateStore({ orca, local, show, failed }: TemplateDeps) {
  const kept = local.get(UNSAVED_KEY)
  let edits: ProjectTemplate[] = Array.isArray(kept) ? kept : []
  // Null until a read lands: an edit is never saved over templates that were not read.
  let stored: Templates | null = null
  let saves = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let saving: Promise<void> = Promise.resolve()

  const read = async (): Promise<Templates> => readTemplates(await orca.storage.get(TEMPLATES_KEY))
  const current = (): Templates => withEdits(stored ?? DEFAULT_TEMPLATES, edits)

  function keep(next: ProjectTemplate[]): void {
    edits = next
    local.set(UNSAVED_KEY, edits.length ? edits : null)
  }

  async function load(): Promise<void> {
    const before = saves
    const found = await read()
    // What was saved meanwhile is newer than what this read found.
    if (before === saves) {
      stored = found
      show(current())
    }
  }

  async function save(): Promise<void> {
    const sent = edits
    if (sent.length) {
      // Read already, a save goes out at once: a closing page has no time for more.
      const next = withEdits(stored ?? (await read()), sent)
      await orca.storage.set(TEMPLATES_KEY, next)
      ++saves
      stored = next
      keep(edits.filter((e) => !sent.includes(e)))
    }
  }

  /** Saves every edit still waiting, one that failed before too, and resolves once they landed. */
  function flush(): Promise<void> {
    clearTimeout(timer)
    saving = saving.catch(() => {}).then(save)
    return saving
  }

  function saveSoon(): void {
    clearTimeout(timer)
    timer = setTimeout(() => void flush().catch(failed), SAVE_DELAY_MS)
  }

  function edit(project: ProjectRef, template: string): void {
    keep([...edits.filter((e) => !sameRepo(e.repo, project.repo)), { repo: project.repo, name: project.name, template }])
    show(current())
    saveSoon()
  }

  if (edits.length) {
    saveSoon()
  }
  return { initial: current(), load, edit, flush }
}
