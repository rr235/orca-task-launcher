// Runs the workflows: their run states, start, stop, save and delete.
import { randomUUID } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import { closeTerminal, createTerminal, listTerminals, readTerminal, sendToTerminal, splitTerminal, switchTerminal, titlePane } from './commands'
import { outputCursor, terminalTail } from './terminals'
import type { TerminalRow } from './terminals'
import type { Workflow, WorkflowInput, WorkflowProject, WorkflowStatus } from '../protocol'
import { layoutOf, rerunCommand, runCommand } from './shared'
import { probe } from './ports'
import { invalid, workflowTerminals, neighbourTerminal, portOf, printedUrls, runningProblem, runState, runStates, saveWorkflow, startStep, terminalTitle } from './rules'
import type { RunObservation, RunState } from './rules'
import { workflowStore } from './store'

// How much of a workflow's terminal output is searched for the address it printed.
const OUTPUT_LINES = '400'
// How long a start can still print a likelier address than the one read first.
const SETTLE_MS = 60_000

/** A new workflow's id: its name in lowercase letters and digits, and a short random part. */
const newId = (name: string) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workflow'}-${randomUUID().slice(0, 8)}`

export function workflowRunner(orca: OrcaWorkerApi) {
  const store = workflowStore(orca.storage)
  const log = (message: string) => orca.log(message)
  // When each workflow was last started from here.
  const startedAt = new Map<string, number>()

  /** Save discovered terminals, including manual starts, and retain closed associations. */
  function watchStates(list: Workflow[], terminals: TerminalRow[], observed: RunObservation[]) {
    return store.saveWatched((known, stored) => runStates(list, workflowTerminals(stored, terminals, known), observed))
  }

  /**
   * The address each server printed in its terminal since its latest start, or ever when none is
   * known, saved for next time. Only the address of a port its own terminal serves is one: a command
   * also prints those of other services. A typed address stays.
   */
  async function learnUrls(list: Workflow[], own: Record<string, string | null>, ports: ReturnType<typeof probe>): Promise<Workflow[]> {
    const started = await store.starts()
    const relearn = (a: Workflow) => !(a.urlTyped && a.url) && (!a.url || a.id in started)
    const learned = new Map<string, { from: string | null; url: string }>()
    // The starts that will print no likelier address, with the cursor each was read from.
    const settled = new Map<string, string | null>()
    // Workflow id -> the cursor read from and where that page ended, when it held no address.
    const paged = new Map<string, [string, string]>()
    await Promise.all(
      list.map(async (a) => {
        const terminal = own[a.id]
        if (!terminal || !relearn(a)) {
          return
        }
        const cursor = started[a.id] ?? null
        try {
          const json = await readTerminal(terminal, OUTPUT_LINES, cursor)
          const printed = printedUrls(terminalTail(json))
          const next = cursor ? outputCursor(json, 'next') : null
          if (!printed.length && cursor && next && next !== cursor) {
            paged.set(a.id, [cursor, next])
          }
          for (const { url, local } of printed) {
            if ((await ports.servers(portOf(url) as number)).serving === terminal) {
              learned.set(a.id, { from: a.url, url })
              if (a.id in started && (local || Date.now() - (startedAt.get(a.id) ?? 0) > SETTLE_MS)) {
                settled.set(a.id, cursor)
              }
              return
            }
          }
        } catch {
          // Unread now; the next refresh tries again.
        }
      })
    )
    if (paged.size) {
      // The next refresh reads on from there, unless a start marked the workflow again meanwhile.
      await store.moveStarts(paged)
    }
    if (!learned.size) {
      return list
    }
    await store.settleStarts(settled)
    // Only over the address read before, in case the person saved another meanwhile.
    return store.change((current) =>
      current.map((a) => {
        const found = learned.get(a.id)
        return found && relearn(a) && a.url === found.from ? { ...a, url: found.url } : a
      })
    )
  }

  /** Every workflow with its run state, once the addresses they printed are learned. */
  async function load(): Promise<WorkflowStatus[]> {
    const [stored, terminals, known] = await Promise.all([store.workflows(), listTerminals(), store.handles()])
    const own = workflowTerminals(stored, terminals, known)
    const ports = probe(terminals, log)
    const list = await learnUrls(stored, own, ports)
    const observed = await Promise.all(list.map((a) => ports.observe(a, own[a.id] ?? null)))
    const { states } = await watchStates(list, terminals, observed)
    return list.map((a, index) => ({
      id: a.id,
      name: a.name,
      steps: a.steps,
      projectId: a.projectId,
      url: a.url,
      ...(a.color ? { color: a.color } : {}),
      ...(a.layout ? { layout: a.layout } : {}),
      ...(a.newTab ? { newTab: true } : {}),
      ...states[index]
    }))
  }

  /** Read live run state without writing, so replacement checks can run inside the storage queue. */
  async function observeNow(a: Workflow) {
    const [list, terminals, known] = await Promise.all([store.workflows(), listTerminals(), store.handles()])
    const own = workflowTerminals(list, terminals, known)
    const mine = own[a.id] ?? null
    const ports = probe(terminals, log)
    const [observed, running] = await Promise.all([ports.observe(a, mine, true), mine ? ports.commandRunning(mine) : Promise.resolve(false)])
    return { terminals, observed, running, state: runState(a, own, observed) }
  }

  /** The workflow's run state now, with the terminal the panel started it in, asking lsof even when the port check fails. */
  async function stateNow(a: Workflow): Promise<RunState & { own: string | null; commandRunning: boolean }> {
    const { terminals, observed, running } = await observeNow(a)
    const watched = await watchStates([a], terminals, [observed])
    const state = watched.states[0]
    return { ...state, own: watched.terminals[a.id] ?? null, commandRunning: running }
  }

  /** Where the terminal's output ends now, so the address the rerun prints is read from there. */
  async function outputEnd(terminal: string): Promise<string | null> {
    try {
      return outputCursor(await readTerminal(terminal, '1'))
    } catch {
      return null
    }
  }

  // Terminals open one at a time, so two workflows started together share a tab.
  let opening: Promise<unknown> = Promise.resolve()
  function openTerminal(id: string): Promise<void> {
    const next = opening.then(() => openBeside(id))
    opening = next.catch(() => undefined)
    return next
  }

  /** Opens the workflow's terminal in the tab of its project's other open workflow terminals, else (or with `newTab`) in a new tab. */
  async function openBeside(id: string): Promise<void> {
    // Read now: settings can be saved while this start waits for another terminal to open.
    const [a, list, terminals, known] = await Promise.all([store.workflow(id), store.workflows(), listTerminals(), store.handles()])
    const beside = neighbourTerminal(a, list, terminals, known)
    // A failed split never falls back to a new tab: one that timed out can still open and run the command.
    const { handle, output } = beside
      ? await splitTerminal(beside, layoutOf(a), runCommand(a.steps))
      : await createTerminal(a.path, terminalTitle(a), runCommand(a.steps))
    if (!handle) {
      orca.log(`no terminal handle in: ${output.slice(0, 300)}`)
      return
    }
    await store.setHandle(a.id, handle)
    try {
      await titlePane(handle, terminalTitle(a))
      if (beside) {
        await switchTerminal(handle)
      }
    } catch (error) {
      // The workflow runs either way.
      orca.log(`could not title or show ${handle}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async function startWorkflow(a: Workflow): Promise<null> {
    const { own, commandRunning: running, ...state } = await stateNow(a)
    const step = startStep(state, own, running)
    if (step === 'show') {
      if (state.terminal) {
        await switchTerminal(state.terminal)
      }
      return null
    }
    startedAt.set(a.id, Date.now())
    if (step === 'rerun' && own) {
      // Its terminal is open but the server stopped: run the command there again.
      await store.markStart(a.id, await outputEnd(own))
      await sendToTerminal(own, rerunCommand(a.path, a.steps))
      await switchTerminal(own)
      return null
    }
    // A new terminal's whole output is this start's.
    await store.markStart(a.id, null)
    await openTerminal(a.id)
    return null
  }

  // One start per workflow at a time, so a double press opens one terminal.
  const starting = new Map<string, Promise<null>>()
  function start(id: string): Promise<null> {
    const existing = starting.get(id)
    if (existing) {
      return existing
    }
    const pending = store
      .workflow(id)
      .then(startWorkflow)
      .finally(() => starting.delete(id))
    starting.set(id, pending)
    return pending
  }

  /** Brings the workflow's terminal to the front; never runs its command. */
  async function show(id: string): Promise<null> {
    const { terminal } = await stateNow(await store.workflow(id))
    if (!terminal) {
      throw invalid('It has no open terminal.')
    }
    await switchTerminal(terminal)
    return null
  }

  async function stop(id: string): Promise<null> {
    // The terminal it is watched in: never a terminal of another service on its port.
    const live = (await stateNow(await store.workflow(id))).terminal
    if (live) {
      await closeTerminal(live)
    }
    await store.forgetStarts([id])
    return null
  }

  /** Refuses a change a running workflow must stop for first; `next` is the workflow after it, if any. */
  async function checkRunning(workflow: Workflow | undefined, next: Workflow | undefined): Promise<void> {
    const problem = workflow && runningProblem(workflow, next)
    if (problem) {
      const { state, running } = await observeNow(workflow)
      if (state.up || running || starting.has(workflow.id)) {
        throw invalid(problem)
      }
    }
  }

  async function save(input: WorkflowInput, projects: readonly WorkflowProject[]): Promise<null> {
    // Where the output of a workflow that gives up its address ends: the next one is read from there.
    let end: string | null = null
    await store.change(async (current) => {
      const saved = saveWorkflow(current, input, projects, newId(input.name))
      const [before, after] = [current, saved].map((list) => list.find((a) => a.id === input.id))
      await checkRunning(before, after)
      if (before?.url && !after?.url) {
        const [terminals, known] = await Promise.all([listTerminals(), store.handles()])
        const own = workflowTerminals(current, terminals, known)[before.id]
        end = own ? await outputEnd(own) : null
      }
      return saved
    })
    if (input.id && end) {
      await store.markStart(input.id, end)
    }
    return null
  }

  async function remove(id: string): Promise<null> {
    await store.change(async (current) => {
      await checkRunning(current.find((a) => a.id === id), undefined)
      return current.filter((a) => a.id !== id)
    })
    await store.forgetTerminal(id)
    return null
  }

  /** Saves the order of `ids`; a workflow it does not name, such as one added meanwhile, stays last. */
  async function reorder(ids: readonly string[]): Promise<null> {
    const place = (id: string) => (ids.includes(id) ? ids.indexOf(id) : ids.length)
    await store.change((current) => [...current].sort((a, b) => place(a.id) - place(b.id)))
    return null
  }

  return { load, start, show, stop, save, reorder, delete: remove }
}
