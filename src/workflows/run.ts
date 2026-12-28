// Runs the workflows: their run states, start, stop, save and delete.
import { randomUUID } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import { agentPanes, closeTerminal, createTerminal, listTerminals, listWorkspaces, readTerminal, sendToTerminal, splitTerminal, switchTerminal, titlePane } from './commands'
import { outputCursor, terminalTail } from './terminals'
import type { Workflow, WorkflowInput, WorkflowProject, WorkflowStatus } from '../protocol'
import { layoutOf, runCommand } from './shared'
import { probe } from './ports'
import { workflowTerminals, neighbourTerminal, printedUrl, relearnedUrl, runningProblem, runState, runStates, saveWorkflow, startStep, terminalTitle } from './rules'
import type { RunObservation, RunState } from './rules'
import { workflowStore } from './store'
import type { Handles } from './store'

// How much of a workflow's terminal output is searched for the address it printed.
const OUTPUT_LINES = '400'

/** A new workflow's id: its name in lowercase letters and digits, and a short random part. */
const newId = (name: string) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workflow'}-${randomUUID().slice(0, 8)}`

/** What the run states are worked out from. */
export type WorkflowsOutput = { terminalsJson: string; known: Handles }

export function workflowRunner(orca: OrcaWorkerApi) {
  const store = workflowStore(orca.storage)
  const log = (message: string) => orca.log(message)

  /** Save discovered terminals, including manual starts, and retain closed associations. */
  function watchStates(list: Workflow[], terminalsJson: string, observed: RunObservation[]) {
    return store.saveWatched((known, stored) => runStates(list, workflowTerminals(stored, terminalsJson, known), observed))
  }

  /**
   * The address each server printed in its terminal since its latest start, or ever when none is
   * known, saved for next time. A typed address stays.
   */
  async function learnUrls(list: Workflow[], terminals: Record<string, string | null>): Promise<Workflow[]> {
    const started = await store.starts()
    const relearn = (a: Workflow) => !(a.urlTyped && a.url) && (!a.url || a.id in started)
    const learned = new Map<string, string>()
    // Workflow id -> the cursor read from and where that page ended, when it held no address.
    const paged = new Map<string, [string, string]>()
    await Promise.all(
      list.map(async (a) => {
        const terminal = terminals[a.id]
        if (!terminal || !relearn(a)) {
          return
        }
        const cursor = started[a.id]
        try {
          const json = await readTerminal(terminal, OUTPUT_LINES, cursor)
          const url = printedUrl(terminalTail(json))
          const next = cursor ? outputCursor(json, 'next') : null
          if (url) {
            learned.set(a.id, url)
          } else if (cursor && next && next !== cursor) {
            paged.set(a.id, [cursor, next])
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
    await store.forgetStarts([...learned.keys()])
    // Checked again, in case the person saved meanwhile.
    return store.change((current) => current.map((a) => (learned.has(a.id) && relearn(a) ? { ...a, url: relearnedUrl(a.url, learned.get(a.id) as string) } : a)))
  }

  async function read(): Promise<WorkflowsOutput> {
    const [terminalsJson, known] = await Promise.all([listTerminals(), store.handles()])
    return { terminalsJson, known }
  }

  /** Each workflow with its run state. */
  async function statuses({ terminalsJson, known }: WorkflowsOutput, workspacesJson: string): Promise<WorkflowStatus[]> {
    let list = await store.workflows()
    const terminals = workflowTerminals(list, terminalsJson, known)
    list = await learnUrls(list, terminals)
    const agents = agentPanes(workspacesJson)
    const ports = probe(terminalsJson, async () => agents, log)
    const observed = await Promise.all(list.map((a) => ports.observe(a, terminals[a.id] ?? null)))
    const { states } = await watchStates(list, terminalsJson, observed)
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
    const [list, terminalsJson, known] = await Promise.all([store.workflows(), listTerminals(), store.handles()])
    const own = workflowTerminals(list, terminalsJson, known)
    const mine = own[a.id] ?? null
    const agents = async () => agentPanes(await listWorkspaces())
    const ports = probe(terminalsJson, agents, log)
    const [observed, running] = await Promise.all([ports.observe(a, mine, true), mine ? ports.commandRunning(mine) : Promise.resolve(false)])
    return { terminalsJson, observed, running, state: runState(a, own, observed) }
  }

  /** The workflow's run state now, with the terminal the panel started it in, asking lsof even when the port check fails. */
  async function stateNow(a: Workflow): Promise<RunState & { own: string | null; commandRunning: boolean }> {
    const { terminalsJson, observed, running } = await observeNow(a)
    const watched = await watchStates([a], terminalsJson, [observed])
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
    const [list, terminalsJson, known] = await Promise.all([store.workflows(), listTerminals(), store.handles()])
    // Settings can be saved while this start waits for another terminal to open.
    const a = list.find((workflow) => workflow.id === id)
    if (!a) {
      throw Object.assign(new Error(`Unknown command ${id}`), { code: 'invalid_params' })
    }
    const beside = neighbourTerminal(a, list, terminalsJson, known)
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
    if (step === 'rerun' && own) {
      // Its terminal is open but the server stopped: run the command there again.
      await store.markStart(a.id, await outputEnd(own))
      await sendToTerminal(own, runCommand(a.steps))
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
        throw Object.assign(new Error(problem), { code: 'invalid_params' })
      }
    }
  }

  async function save(input: WorkflowInput, projects: readonly WorkflowProject[]): Promise<null> {
    await store.change(async (current) => {
      const saved = saveWorkflow(current, input, projects, newId(input.name))
      await checkRunning(current.find((a) => a.id === input.id), saved.find((a) => a.id === input.id))
      return saved
    })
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

  return { read, statuses, start, stop, save, reorder, delete: remove }
}
