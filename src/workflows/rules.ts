// The workflows' rules: how one is saved, which Orca terminal it is watched in and whether it runs.
// A workflow runs its steps in a terminal at `path`, the main checkout of an Orca project. It counts
// as running only while the process on its port was started in that terminal (`runState`). Unless
// typed, its address is learned again from what the server prints at each start.
import { lastTerminalOf, terminalAlive, terminalByTitle } from './terminals'
import type { TerminalRow } from './terminals'
import type { Workflow, WorkflowInput, WorkflowProject } from '../protocol'
import { isTone, TONES } from '../tones'
import { isLayout, normalUrl, runCommand } from './shared'

/** The terminal title a workflow's terminal gets, so it is found again after a worker restart. The
 *  prefix keeps it apart from agent terminals, which take their conversation's name. */
export const terminalTitle = (workflow: Pick<Workflow, 'id' | 'name'>): string => `⚡ ${workflow.name}${titleMark(workflow)}`

/** The end of that title: a rename never changes it, so the terminal is found by it. */
const titleMark = (workflow: Pick<Workflow, 'id'>): string => ` (${workflow.id})`

/**
 * Each workflow's own terminal among the live ones: the one the panel started it in
 * (`known`, by handle) while it is open in the workflow's folder, else one with its title. A closed
 * or disconnected watched terminal stays null; a workflow never watched has no entry. Workflows share
 * a tab, so a terminal another workflow was started in is never found by title.
 */
export function workflowTerminals(
  workflows: readonly Pick<Workflow, 'id' | 'name' | 'path'>[],
  terminals: readonly TerminalRow[],
  known: Readonly<Record<string, string>>
): Record<string, string | null> {
  return Object.fromEntries(
    workflows.flatMap((a) => {
      const handle = known[a.id]
      const live = handle && terminalAlive(terminals, handle, a.path) ? handle : terminalByTitle(terminals, titleMark(a), a.path, othersTerminals(known, a.id))
      return handle || live ? [[a.id, live]] : []
    })
  )
}

const othersTerminals = (known: Readonly<Record<string, string>>, id: string) => new Set(Object.entries(known).flatMap(([other, handle]) => (other === id ? [] : [handle])))

/**
 * The open terminal a new one for `workflow` joins: the last one of another workflow in its checkout, or
 * null. A workflow with `newTab` joins none, and none joins it.
 */
export function neighbourTerminal(
  workflow: Pick<Workflow, 'id' | 'path' | 'newTab'>,
  workflows: readonly Pick<Workflow, 'id' | 'name' | 'path' | 'newTab'>[],
  terminals: readonly TerminalRow[],
  known: Readonly<Record<string, string>>
): string | null {
  if (workflow.newTab) {
    return null
  }
  const others = workflows.filter((a) => a.id !== workflow.id && a.path === workflow.path && !a.newTab)
  const open = Object.values(workflowTerminals(others, terminals, known)).filter((handle) => handle !== null)
  return lastTerminalOf(terminals, new Set(open))
}

/** The port an address points at, or null for one that is not a local http address. */
export function portOf(url: string | null): number | null {
  if (!url) {
    return null
  }
  try {
    const parsed = new URL(url)
    const host = parsed.hostname
    if (!['http:', 'https:'].includes(parsed.protocol) ||
      !(host === 'localhost' || host.endsWith('.localhost') || ['127.0.0.1', '0.0.0.0', '[::1]', '[::]'].includes(host))) {
      return null
    }
    return parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80
  } catch {
    return null
  }
}

const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|(?:[a-z0-9-]+\.)+localhost):\d+[^\s'"<>)\]]*/gi

/**
 * The address a dev server printed as it started: the last one on a line that says `Local` (Vite and
 * Next.js print it so), else the last local address, since a command that starts other services
 * first prints theirs earlier. The last, so a rerun in the same terminal wins over the run before.
 * `0.0.0.0` opens as `localhost`; a trailing slash or full stop is dropped.
 */
export function printedUrl(lines: readonly string[]): string | null {
  let local: string | null = null
  let last: string | null = null
  for (const line of lines) {
    const found = line.match(LOCAL_URL)
    if (!found) {
      continue
    }
    last = found[0]
    if (/\blocal\b/i.test(line)) {
      local = found[0]
    }
  }
  const url = local ?? last
  return url ? normalUrl(tidy(url)) : null
}

const tidy = (url: string) => url.replace('://0.0.0.0', '://localhost').replace(/[/.,;:]+$/, '')

const isStep = (step: unknown): step is string => typeof step === 'string'

/** The stored list, without entries that are not workflows. */
export function storedWorkflows(value: unknown): Workflow[] {
  return (Array.isArray(value) ? value : []).filter(
    (w): w is Workflow =>
      typeof w?.id === 'string' && typeof w.name === 'string' && typeof w.path === 'string' && typeof w.projectId === 'string' &&
      Array.isArray(w.steps) && w.steps.length > 0 && w.steps.every(isStep)
  )
}

const invalid = (message: string) => Object.assign(new Error(message), { code: 'invalid_params' })

/**
 * The list with `input` added, or replacing the workflow with its id. A typed `url` is the address
 * (empty: read it at the next Run); without one, new steps or a new project forget the address the
 * server printed. Empty steps are dropped. A `color` is one of the panel's tones. A `layout` is kept
 * only when stacked, `newTab` only when true.
 */
export function saveWorkflow(workflows: Workflow[], input: WorkflowInput, projects: readonly WorkflowProject[], newId: string): Workflow[] {
  const name = input.name.trim()
  const steps = (Array.isArray(input.steps) ? input.steps : []).filter(isStep).map((step) => step.trim()).filter(Boolean)
  const project = projects.find((p) => p.id === input.projectId)
  if (!name || steps.length === 0) {
    throw invalid('A command needs a name and a step.')
  }
  const typed = input.url === undefined ? undefined : normalUrl(input.url)
  if (input.url?.trim() && !typed) {
    throw invalid(`Not a web address: ${input.url}`)
  }
  if (!project?.path) {
    throw invalid('Choose a project with a main checkout.')
  }
  const { color } = input
  if (color !== undefined && !isTone(color)) {
    throw invalid(`Choose one of these colours: ${TONES.map(([tone]) => tone).join(', ')}`)
  }
  if (input.layout !== undefined && !isLayout(input.layout)) {
    throw invalid('A layout is side-by-side or stacked.')
  }
  const existing = input.id ? workflows.find((a) => a.id === input.id) : undefined
  if (input.id && !existing) {
    throw invalid(`Unknown command ${input.id}`)
  }
  // The form sends back the address it showed: unchanged, it is still printed or typed as before.
  const typedNew = typed !== undefined && typed !== (existing?.url ?? null)
  const keepsTyped = !typedNew && Boolean(existing?.urlTyped && existing.url)
  const forgets = existing?.projectId !== project.id || existing.path !== project.path || runCommand(steps) !== runCommand(existing.steps)
  const url = typedNew ? typed : keepsTyped || !forgets ? (existing?.url ?? null) : null
  const tone = color ?? existing?.color
  const layout = input.layout ?? existing?.layout
  const newTab = input.newTab ?? existing?.newTab
  const next: Workflow = {
    id: existing?.id ?? newId,
    name,
    steps,
    projectId: project.id,
    path: project.path,
    url,
    urlTyped: Boolean(url) && (typedNew || keepsTyped),
    ...(tone ? { color: tone } : {}),
    ...(layout === 'stacked' ? { layout } : {}),
    ...(newTab === true ? { newTab } : {})
  }
  return existing ? workflows.map((a) => (a.id === existing.id ? next : a)) : [...workflows, next]
}

/** Why a running workflow must stop before this change, or null for a safe edit. */
export function runningProblem(workflow: Workflow, next: Workflow | undefined): string | null {
  if (!next) {
    return `Stop ${workflow.name} before removing it.`
  }
  if (next.projectId !== workflow.projectId || next.path !== workflow.path || runCommand(next.steps) !== runCommand(workflow.steps)) {
    return `Stop ${workflow.name} before changing its steps or project.`
  }
  return null
}

/**
 * The address to keep once a start printed `printed`: the stored one while the port is the same,
 * since an address typed before typed ones were marked (such as `demo.localhost:3100` for a server
 * printing `localhost:3100`) looks like a printed one; the printed one when the port moved.
 */
export function relearnedUrl(stored: string | null, printed: string): string {
  return stored && portOf(stored) !== null && portOf(stored) === portOf(printed) ? stored : printed
}

/** Observations of a workflow's listener and foreground command, read by the worker. */
export type RunObservation = {
  serving: string | null
  inFolder: boolean
  commandRunning: boolean
}

/** Whether a workflow is running, and the Orca terminal it is watched in. Stop targets this terminal. */
export type RunState = { up: boolean; terminal: string | null }
type WatchedWorkflow = Pick<Workflow, 'id' | 'path' | 'url'>

/**
 * A known port runs only when its listener belongs to the watched terminal. Missing ownership
 * never proves that. Before a URL is known, a foreground command in that terminal is enough.
 * Only a workflow never watched can adopt a manually started server from its project folder.
 */
export function runState(
  a: WatchedWorkflow,
  own: Readonly<Record<string, string | null>>,
  observed: RunObservation
): RunState {
  const mine = own[a.id] ?? null
  const stopped: RunState = { up: false, terminal: mine }
  if (!portOf(a.url)) {
    return { up: mine !== null && observed.commandRunning, terminal: mine }
  }
  if (mine) {
    return { up: observed.serving === mine, terminal: mine }
  }
  const serving = observed.serving
  if (a.id in own || !serving || Object.values(own).includes(serving) || !observed.inFolder) {
    return stopped
  }
  return { up: true, terminal: serving }
}

/** Reserve discovered terminals in workflow order, so two workflows never adopt the same terminal. */
export function runStates(
  workflows: readonly WatchedWorkflow[],
  own: Readonly<Record<string, string | null>>,
  observations: readonly RunObservation[]
): { states: RunState[]; terminals: Record<string, string | null> } {
  const terminals = { ...own }
  const states = workflows.map((a, index) => {
    const state = runState(a, terminals, observations[index])
    if (state.terminal) {
      terminals[a.id] = state.terminal
    }
    return state
  })
  return { states, terminals }
}

/**
 * What Run does: show the terminal of a running workflow, run the command again in its open terminal,
 * or open a new one. A terminal still running a command is only shown, so the command is never typed
 * into a server that is starting or listens on a port other than the one stored.
 */
export function startStep(state: RunState, own: string | null, commandRunning: boolean): 'show' | 'rerun' | 'create' {
  if (own) {
    return state.up || commandRunning ? 'show' : 'rerun'
  }
  return state.up ? 'show' : 'create'
}
