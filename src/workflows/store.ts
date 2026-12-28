// The workflows in plugin storage: the list as the person saved it, the terminal each was
// started in and where its latest start's output begins. Every change goes through one queue, so
// concurrent requests never overwrite each other.
import type { OrcaWorkerApi } from 'orca/worker'
import type { Workflow } from '../protocol'
import { invalid, storedWorkflows } from './rules'

// The workflows, as the person last saved them.
const WORKFLOWS_KEY = 'workflows'
// Workflow id -> the terminal handle it was started in, kept across worker restarts.
const HANDLES_KEY = 'workflowTerminals'
export type Handles = Record<string, string>
// Workflow id -> where the output of its latest start begins (null: read the tail), until it prints its address.
const STARTS_KEY = 'workflowStarts'
export type Starts = Record<string, string | null>

export function workflowStore(storage: OrcaWorkerApi['storage']) {
  async function record<T>(key: string): Promise<Record<string, T>> {
    const stored = await storage.get(key)
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, T>) : {}
  }
  const handles = (): Promise<Handles> => record<string>(HANDLES_KEY)
  const starts = (): Promise<Starts> => record<string | null>(STARTS_KEY)

  // All storage read-modify-write operations share a queue, including concurrent workflows.
  let writes: Promise<unknown> = Promise.resolve()
  function write<T>(edit: () => Promise<T>): Promise<T> {
    const next = writes.then(edit)
    writes = next.catch(() => undefined)
    return next
  }

  /** The stored workflows; none before anything was saved. */
  async function workflows(): Promise<Workflow[]> {
    return storedWorkflows(await storage.get(WORKFLOWS_KEY))
  }

  async function workflow(id: string): Promise<Workflow> {
    const found = (await workflows()).find((a) => a.id === id)
    if (!found) {
      throw invalid(`Unknown command ${id}`)
    }
    return found
  }

  // Changes to the stored list run one at a time, so a save and a learned address never overwrite each other.
  function change(edit: (workflows: Workflow[]) => Workflow[] | Promise<Workflow[]>): Promise<Workflow[]> {
    return write(async () => {
      const current = await workflows()
      const edited = await edit(current)
      if (JSON.stringify(edited) !== JSON.stringify(current)) {
        await storage.set(WORKFLOWS_KEY, edited)
      }
      return edited
    })
  }

  /** Marks a start, so the address its output prints replaces the stored one. */
  async function markStart(id: string, cursor: string | null): Promise<void> {
    await write(async () => storage.set(STARTS_KEY, { ...(await starts()), [id]: cursor }))
  }

  async function forgetStarts(ids: readonly string[]): Promise<void> {
    await write(async () => {
      const current = await starts()
      if (ids.some((id) => id in current)) {
        await storage.set(STARTS_KEY, Object.fromEntries(Object.entries(current).filter(([id]) => !ids.includes(id))))
      }
    })
  }

  /** Forgets each start whose mark is still the cursor it was read from, not one a newer start set. */
  async function settleStarts(read: ReadonlyMap<string, string | null>): Promise<void> {
    await write(async () => {
      const current = await starts()
      const left = Object.entries(current).filter(([id, cursor]) => read.get(id) !== cursor)
      if (left.length < Object.keys(current).length) {
        await storage.set(STARTS_KEY, Object.fromEntries(left))
      }
    })
  }

  /** Moves each start's cursor from `from` to `to`, unless a start marked the workflow again meanwhile. */
  async function moveStarts(moves: ReadonlyMap<string, [from: string, to: string]>): Promise<void> {
    await write(async () => {
      const current = await starts()
      const moved = [...moves].filter(([id, [from]]) => current[id] === from)
      if (moved.length) {
        await storage.set(STARTS_KEY, { ...current, ...Object.fromEntries(moved.map(([id, [, to]]) => [id, to])) })
      }
    })
  }

  /**
   * Saves the terminals `watch` finds, from the stored handles and workflows, keeping closed
   * associations, and answers what it found.
   */
  function saveWatched<T extends { terminals: Record<string, string | null> }>(watch: (known: Handles, workflows: Workflow[]) => T): Promise<T> {
    return write(async () => {
      const known = await handles()
      const watched = watch(known, await workflows())
      const live = Object.fromEntries(Object.entries(watched.terminals).filter((entry): entry is [string, string] => entry[1] !== null))
      const next = { ...known, ...live }
      if (JSON.stringify(next) !== JSON.stringify(known)) {
        await storage.set(HANDLES_KEY, next)
      }
      return watched
    })
  }

  async function setHandle(id: string, handle: string): Promise<void> {
    await write(async () => storage.set(HANDLES_KEY, { ...(await handles()), [id]: handle }))
  }

  async function forgetTerminal(id: string): Promise<void> {
    await write(async () => {
      const { [id]: _, ...rest } = await handles()
      await storage.set(HANDLES_KEY, rest)
    })
    await forgetStarts([id])
  }

  return { workflows, workflow, change, handles, starts, markStart, forgetStarts, settleStarts, moveStarts, saveWatched, setHandle, forgetTerminal }
}
