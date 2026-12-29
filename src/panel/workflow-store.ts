// The Workflows side of the panel's state: the saved workflows with their run states, and the
// draft of the form in its popover.
import type { OrcaFrameApi } from 'orca/frame'
import type { WorkflowLayout, WorkflowProject, WorkflowStatus } from '../protocol'
import type { Tone } from '../tones'
import { layoutOf, normalUrl } from '../workflows/shared'
import type { LocalStore } from './store'

// A workflow with an address is watched by its port, at a slower pace than one whose command just runs and ends.
const POLL_MS = 15000
const FAST_POLL_MS = 2000
// How many quick checks a start gets to show as running before the row offers Run again.
const START_CHECKS = 10

export type Draft = { id?: string; name: string; color?: Tone; projectId: string; steps: string[]; url: string; layout: WorkflowLayout; newTab: boolean }
export type Mode = 'list' | 'manage'

export type WorkflowState = {
  /** Null until the first answer. */
  list: WorkflowStatus[] | null
  projects: WorkflowProject[]
  error: string | null
  open: Set<string>
  pending: Record<string, 'start' | 'stop'>
  mode: Mode
  /** What the form holds; kept when it closes without Cancel, unless nothing was changed. */
  draft: Draft | null
  /** Whether the list of projects is open over the form. */
  choosingProject: boolean
  formError: string | null
  saving: boolean
}

const LOAD_FAILED = 'Could not load the commands.'
const SAVED_KEY = 'workflows'
/** `untouched` is the draft as its form opened, as JSON, to tell whether anything was changed. */
type Kept = { draft: Draft; untouched: string }
type Saved = Pick<WorkflowState, 'list' | 'projects' | 'mode' | 'draft'> & Partial<Pick<Kept, 'untouched'>> & { /** The unsaved drafts of the other forms, by command, and by '' for a new one. */ others?: Record<string, Kept> }

/** What is missing before the form can be saved, or null. */
export function draftProblem(draft: Draft): string | null {
  if (!draft.projectId) {
    return 'Choose a project.'
  }
  if (!draft.name.trim()) {
    return 'Enter a command name.'
  }
  if (!draft.steps.some((step) => step.trim())) {
    return 'Enter at least one step.'
  }
  // The address is optional: empty, it is read from the server's output at the next Run.
  return !draft.url.trim() || normalUrl(draft.url) ? null : 'Enter a web address such as localhost:3000.'
}

/** What the worker said is wrong with a save; Orca puts the plugin and the request before it. */
function problemOf(error: unknown, fallback: string): string {
  const { code, message } = error as { code?: string; message?: string }
  return code === 'invalid_params' && message ? message.replace(/^.*? with invalid_params: /, '') : fallback
}

type WorkflowDeps = {
  orca: Pick<OrcaFrameApi, 'plugin'>
  local: LocalStore
  changed: () => void
  /** Keeps the selected project while a request brings a terminal to the front. */
  keepProject: <T>(request: Promise<T>) => Promise<T>
  /** Takes the form off the panel once it is saved or cancelled. */
  formDone: () => void
}

export function workflowStore({ orca, local, changed, keepProject, formDone }: WorkflowDeps) {
  const saved = local.get(SAVED_KEY) as Saved | null
  const state: WorkflowState = {
    list: saved?.list ?? null,
    projects: saved?.projects ?? [],
    error: null,
    open: new Set(),
    pending: {},
    // An earlier version kept the open form as a mode.
    mode: saved?.mode === 'manage' ? 'manage' : 'list',
    draft: saved?.draft ?? null,
    choosingProject: false,
    formError: null,
    saving: false
  }
  let disposed = false
  let loadedAt = 0
  let reading: Promise<void> | null = null
  // The changes shown before they are saved, ever and still on their way.
  let changes = 0
  let unsaved = 0
  // Which opening of the form shows, so a save that ends late leaves a newer one alone.
  let opened = 0
  let untouched = saved?.untouched ?? ''
  const others = saved?.others ?? {}

  // An unsaved form is kept too: Orca closes the page whenever another sidebar tab shows.
  function commit(change: Partial<WorkflowState> = {}): void {
    Object.assign(state, change)
    const { list, projects, mode, draft } = state
    local.set(SAVED_KEY, { list, projects, mode, draft, untouched, others } satisfies Saved)
    changed()
  }

  async function read(): Promise<void> {
    const before = unsaved ? null : changes
    try {
      const { workflows, projects } = await orca.plugin.request('workflows.load', undefined, { timeoutMs: 60000 })
      if (!disposed) {
        // What a Run or a save reported stays until the next one: this read says nothing about it.
        // One from before a change was saved still has the old list.
        commit({ list: before === changes ? workflows : state.list, projects, error: state.error === LOAD_FAILED ? null : state.error })
      }
    } catch {
      if (!disposed) {
        commit({ error: LOAD_FAILED })
      }
    }
    loadedAt = Date.now()
  }

  /** Reads the run states; callers that ask while a read runs share it. */
  const load = (): Promise<void> => (reading ??= read().finally(() => (reading = null)))
  /** A read that starts now, so it shows what just changed. */
  const reload = async (): Promise<void> => {
    await reading
    await load()
  }

  /** Shows a change at once, saves it, and reads the list again. */
  async function saveShown(list: WorkflowStatus[], request: () => Promise<unknown>, fallback: string): Promise<void> {
    ++changes
    ++unsaved
    commit({ list, error: null })
    const problem = await request().then(() => null, (error) => problemOf(error, fallback))
    --unsaved
    await reload()
    if (problem) {
      commit({ error: problem })
    }
  }

  async function start(id: string, wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))): Promise<void> {
    const name = state.list?.find((w) => w.id === id)?.name
    if (state.pending[id]) {
      return
    }
    state.pending[id] = 'start'
    state.error = null
    changed()
    try {
      await keepProject(orca.plugin.request('workflow.start', { id }, { timeoutMs: 60000 }))
      for (let i = 0; i < START_CHECKS && !disposed; i++) {
        await reload()
        if (state.list?.find((w) => w.id === id)?.up !== false) {
          break
        }
        await wait(1000)
      }
    } catch {
      state.error = `Could not run ${name}.`
    }
    delete state.pending[id]
    changed()
  }

  async function stop(id: string): Promise<void> {
    const name = state.list?.find((w) => w.id === id)?.name
    if (state.pending[id]) {
      return
    }
    state.pending[id] = 'stop'
    state.error = null
    changed()
    let failed = false
    try {
      await orca.plugin.request('workflow.stop', { id }, { timeoutMs: 60000 })
    } catch {
      failed = true
    }
    await reload()
    delete state.pending[id]
    if (failed) {
      state.error = `Could not stop ${name}.`
    }
    changed()
  }

  /** Brings a workflow's terminal to the front. */
  async function show(id: string): Promise<void> {
    await keepProject(orca.plugin.request('workflow.show', { id }, { timeoutMs: 60000 })).catch(() => commit({ error: 'Could not show the terminal.' }))
  }

  /** Shows a workflow's steps, or hides them. */
  function toggleOpen(id: string): void {
    if (!state.open.delete(id)) {
      state.open.add(id)
    }
    changed()
  }

  const edited = (): boolean => JSON.stringify(state.draft) !== untouched

  /** Starts the form for a workflow, or for a new one in `projectId`, with what was left in it the last time. */
  function edit(id: string | null, projectId = ''): void {
    if (state.draft && (state.draft.id ?? null) === id) {
      commit({ formError: null })
      return
    }
    ++opened
    if (state.draft && edited()) {
      others[state.draft.id ?? ''] = { draft: state.draft, untouched }
    }
    const kept = others[id ?? '']
    if (kept) {
      delete others[id ?? '']
      untouched = kept.untouched
      commit({ draft: kept.draft, formError: null })
      return
    }
    const w = state.list?.find((item) => item.id === id)
    const runnable = (project: string) => (state.projects.some((p) => p.id === project && p.path) ? project : '')
    const draft: Draft = w
      ? { id: w.id, name: w.name, color: w.color, projectId: w.projectId, steps: [...w.steps], url: w.url ?? '', layout: layoutOf(w), newTab: Boolean(w.newTab) }
      : { name: '', projectId: runnable(projectId), steps: [''], url: '', layout: 'side-by-side', newTab: false }
    untouched = JSON.stringify(draft)
    commit({ draft, formError: null })
  }

  function editDraft(change: Partial<Draft>): void {
    if (state.draft) {
      commit({ draft: { ...state.draft, ...change }, formError: null })
    }
  }

  /** Gives a saved workflow another colour, shown at once and then saved. */
  async function setColor(id: string, color: Tone): Promise<void> {
    const w = state.list?.find((item) => item.id === id)
    if (!w || (w.color ?? 'gray') === color) {
      return
    }
    if (state.draft?.id === id) {
      editDraft({ color })
    } else if (others[id]) {
      others[id].draft.color = color
    }
    const { name, steps, projectId } = w
    const list = (state.list ?? []).map((item) => (item.id === id ? { ...item, color } : item))
    await saveShown(list, () => orca.plugin.request('workflow.save', { id, name, steps, projectId, color }), `Could not save the colour of ${name}.`)
  }

  function drop(): void {
    ++opened
    commit({ draft: null, choosingProject: false, formError: null })
  }

  /** Ends the form and drops what is in it. */
  function close(): void {
    formDone()
    drop()
  }

  /** Notes that the form left the panel. What was typed waits for the next time, unless it is on its way already. */
  function hide(): void {
    if (state.saving) {
      drop()
    } else {
      commit({ draft: edited() ? state.draft : null, choosingProject: false, formError: null })
    }
  }

  /** Sends the form and closes it. Answers whether that worked. */
  async function submit(request: () => Promise<unknown>, fallback: string): Promise<boolean> {
    if (state.saving) {
      return false
    }
    const form = opened
    commit({ saving: true, formError: null })
    const problem = await request().then(() => null, (error) => problemOf(error, fallback))
    if (problem) {
      commit(form === opened ? { formError: problem } : { error: problem })
    } else if (form === opened) {
      close()
    }
    commit({ saving: false })
    await reload()
    return !problem
  }

  async function save(): Promise<boolean> {
    if (state.draft) {
      const draft = state.draft
      const problem = draftProblem(draft)
      if (problem) {
        commit({ formError: problem })
        return false
      }
      return submit(() => orca.plugin.request('workflow.save', draft), `Could not save ${draft.name.trim()}.`)
    }
    return false
  }

  async function remove(): Promise<boolean> {
    const id = state.draft?.id
    return id ? submit(() => orca.plugin.request('workflow.delete', { id }), 'Could not delete the command.') : false
  }

  /** Moves a workflow to a place in the whole list, shown at once and then saved. */
  async function move(id: string, to: number): Promise<void> {
    const list = [...(state.list ?? [])]
    const from = list.findIndex((w) => w.id === id)
    if (from < 0 || to < 0 || to >= list.length || to === from) {
      return
    }
    list.splice(to, 0, ...list.splice(from, 1))
    await saveShown(list, () => orca.plugin.request('workflows.reorder', { ids: list.map((w) => w.id) }), 'Could not save the order.')
  }

  /** Watches the run states: closely while the commands show, slowly while one runs, not at all otherwise. */
  function run(shown: () => boolean): () => void {
    void load()
    const timer = setInterval(() => {
      const list = state.list ?? []
      const running = list.some((w) => w.up)
      const every = shown() && list.some((w) => w.up && !w.url) ? FAST_POLL_MS : POLL_MS
      if ((shown() || running) && Date.now() - loadedAt >= every) {
        void load()
      }
    }, FAST_POLL_MS)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }

  return { state, run, load: reload, start, stop, show, toggleOpen, edit, editDraft, setColor, close, hide, save, remove, move, set: commit }
}
