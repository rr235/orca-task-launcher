// Serves the Task Radar panel, runs its workflows and rewrites the agent's draft when an issue is started from Projects.
// Orca transpiles this file when it loads: no build step. Plugins have no host method for projects,
// issues or worktree creation, so the worker asks the `orca` and `gh` CLIs, which run as the same
// user. A hook failure passes, leaving Orca's default draft.
import process from 'node:process'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  activeProjectId,
  botsOf,
  looksByWorktree,
  BOARDS_QUERY,
  loadErrorMessage,
  openSessions,
  createArgs,
  fetchPages,
  fitBoards,
  fitList,
  graphqlArgs,
  ISSUES_QUERY,
  parseBoards,
  parseRepoIssues,
  sessionsFor,
  shareInFlight,
  type Pages
} from './issues'
import { pictureVersion, readDescription, readPicture } from './bot-pictures'
import { run } from './cli'
import { feedbackAbout, sendFeedback } from './feedback'
import { focusTerminal, renameSession } from './focus'
import { readProjectPicture } from './project-icons'
import { launchSession, loadSessionChoices } from './new-session'
import { listProjects, projectLooks, storedIcon } from './projects'
import { TEMPLATES_KEY, type BoardFields, type Issue, type IssueList, type ProjectRef } from './protocol'
import { openTabCounts } from './open-tabs'
import { applyIssueTemplate, parseIssueLaunch, pickTemplate, readTemplates, renderTemplate } from './rewrite'
import { installedAgents, readDefaultAgent } from './settings'
import { addStar, isStarred } from './star'
import { workflowProjects } from './workflows/commands'
import { workflowRunner } from './workflows/run'

const CREATE_TIMEOUT_MS = 110000
const RETRY_AFTER_TIMEOUT_MS = 5 * 60 * 1000

export default function activate(orca: OrcaWorkerApi): void {
  const log = (message: string) => orca.log(message)

  async function activeProject(): Promise<{ project: ProjectRef | null; psJson: string; listJson: string }> {
    const [psJson, listJson] = await Promise.all([
      run('orca', ['worktree', 'ps', '--json']),
      run('orca', ['worktree', 'list', '--json'])
    ])
    const projectId = activeProjectId(psJson, listJson)
    let project = projectId ? ((await listProjects(log)).find((p) => p.id === projectId) ?? null) : null
    if (projectId && !project) {
      project = (await listProjects(log, true)).find((p) => p.id === projectId) ?? null
    }
    return { project, psJson, listJson }
  }

  // Every page of a paged query of the repo's issues. A reload while the same query still pages,
  // such as from a workspace event or a Start, waits for that load instead of starting another.
  const QUERIES = { issues: ISSUES_QUERY, boards: BOARDS_QUERY } as const
  const loadPages = shareInFlight(async (key: string): Promise<Pages> => {
    const [kind, repo] = key.split(' ') as [keyof typeof QUERIES, string]
    const loaded = await fetchPages((cursor) => run('gh', graphqlArgs(repo, QUERIES[kind], cursor)))
    if (loaded.truncated) {
      log(`${kind}: ${repo} has more open issues than the ${loaded.pages.length} pages loaded; the oldest are left out`)
    }
    return loaded
  })
  const graphqlPages = (repo: string, kind: keyof typeof QUERIES): Promise<Pages> => loadPages(`${kind} ${repo}`)
  const orcaFailed = (error: unknown): IssueList => {
    log(`issues.load: orca failed: ${(error as Error).message}`)
    return { kind: 'error', message: loadErrorMessage(error as Error, 'orca') }
  }

  /** The repo's issues and their worktrees. Board fields never hold this up: see loadBoardFields. */
  async function loadIssues({ projectId }: { projectId: string }): Promise<IssueList> {
    const worktrees = Promise.all([run('orca', ['worktree', 'ps', '--json']), run('orca', ['worktree', 'list', '--json'])])
    // Awaited below; this keeps an early return from leaving the rejection unhandled.
    worktrees.catch(() => undefined)
    let project: ProjectRef | undefined
    try {
      project = (await listProjects(log)).find((p) => p.id === projectId)
    } catch (error) {
      return orcaFailed(error)
    }
    if (!project) {
      return { kind: 'no-project' }
    }
    // The issues query needs only the repo, so it runs while the worktree reads finish.
    const issuesPages = graphqlPages(project.repo, 'issues')
    issuesPages.catch(() => undefined)
    let psJson: string, listJson: string
    try {
      ;[psJson, listJson] = await worktrees
    } catch (error) {
      return orcaFailed(error)
    }
    let loaded: ReturnType<typeof parseRepoIssues> & { truncated: boolean }
    try {
      const { pages, truncated } = await issuesPages
      loaded = { ...parseRepoIssues(pages), truncated }
    } catch (error) {
      log(`issues.load: gh failed: ${(error as Error).message}`)
      return { kind: 'error', message: loadErrorMessage(error as Error, 'gh') }
    }
    const list = fitList({
      kind: 'ready' as const,
      project,
      issues: loaded.issues,
      sessions: sessionsFor(project.id, listJson, psJson),
      viewer: loaded.viewer,
      truncated: loaded.truncated
    })
    if (list.issues.length < loaded.issues.length) {
      log(`issues.load: ${project.repo}: ${list.issues.length} of ${loaded.issues.length} issues fit in one answer`)
    }
    return list
  }

  /** The repo's project board fields. Boards are optional: without the read:project scope or any
   *  boards this rejects, and the panel keeps the list as it is. */
  async function loadBoardFields({ repo }: { repo: string }): Promise<BoardFields> {
    try {
      const { pages, truncated } = await graphqlPages(repo, 'boards')
      const board = fitBoards(parseBoards(pages))
      return truncated ? { ...board, truncated: true } : board
    } catch (error) {
      log(`boardFields.load: no board fields: ${(error as Error).message}`)
      throw new Error('Could not load the board fields.')
    }
  }

  const starts = new Map<string, Promise<null>>()
  // When a create timed out, keyed by issue: Orca may still finish it, so a retry waits.
  const timedOut = new Map<string, number>()

  async function create(input: { projectId: string; repo: string; issue: Issue }): Promise<null> {
    const installed = run('orca', ['agent', 'installed', '--json']).then(installedAgents, (error: Error) => {
      log(`issue.start: could not list installed agents: ${error.message}`)
      return null
    })
    const listJson = await run('orca', ['worktree', 'list', '--json'])
    if (sessionsFor(input.projectId, listJson, '{}')[input.issue.number]) {
      return null
    }
    const key = `${input.projectId}#${input.issue.number}`
    if (Date.now() - (timedOut.get(key) ?? 0) < RETRY_AFTER_TIMEOUT_MS) {
      throw new Error('The last Start for this issue timed out and may still finish. Try again in a few minutes.')
    }
    const templates = readTemplates(await orca.storage.get(TEMPLATES_KEY))
    const template = pickTemplate(templates, input.repo) ?? input.issue.url
    const prompt = renderTemplate(template, {
      url: input.issue.url,
      issue: String(input.issue.number),
      repo: input.repo
    })
    const agent = await readDefaultAgent(log, await installed)
    try {
      await run('orca', createArgs({ projectId: input.projectId, issue: input.issue, agent, prompt }), CREATE_TIMEOUT_MS)
    } catch (error) {
      if ((error as { timedOut?: boolean }).timedOut) {
        timedOut.set(key, Date.now())
      }
      throw error
    }
    return null
  }

  // Each bot's folder as last seen, so the panel asks for a picture by bot and never by path.
  let botFolders = new Map<string, string | null>()
  // The panel checks this every few seconds, so it also carries the sessions: their names change as agents work.
  orca.panels.handle('project.active', async (input) => {
    const [{ project, psJson, listJson }, tabCounts] = await Promise.all([activeProject(), openTabCounts()])
    const shown = input.projectId ?? project?.id
    const found = botsOf(psJson)
    botFolders = new Map(found.map((bot) => [bot.worktreeId, bot.folder]))
    const bots = await Promise.all(found.map(async ({ folder, ...bot }) => {
      const [picture, description] = await Promise.all([pictureVersion(folder), readDescription(folder)])
      return { ...bot, picture, description }
    }))
    const looks = looksByWorktree(listJson, await projectLooks(log))
    return { project, sessions: shown ? sessionsFor(shown, listJson, psJson) : {}, open: openSessions(psJson, tabCounts, looks), bots }
  })
  orca.panels.handle('bot.picture', ({ worktreeId }) => readPicture(botFolders.get(worktreeId) ?? null))
  orca.panels.handle('projects.list', () => listProjects(log))
  orca.panels.handle('project.picture', async ({ projectId }) => readProjectPicture(await storedIcon(projectId, log)))
  orca.panels.handle('issues.load', loadIssues)
  orca.panels.handle('boardFields.load', loadBoardFields)
  orca.panels.handle('issue.start', (input) => {
    const key = `${input.projectId}#${input.issue.number}`
    const existing = starts.get(key)
    if (existing) {
      return existing
    }
    const pending = create(input).finally(() => starts.delete(key))
    starts.set(key, pending)
    return pending
  })
  orca.panels.handle('session.focus', async ({ worktreeId, key }) => {
    // The worktree shows first and stays shown when its session's terminal cannot be focused, as for a chat.
    await orca.host.call('workspace.open', { workspaceId: worktreeId })
    await focusTerminal(orca.host, worktreeId, key).catch((error: Error) => log(`session.focus ${key}: ${error.message}`))
    return null
  })
  orca.panels.handle('session.choices', () => loadSessionChoices(log))
  orca.panels.handle('session.start', async (input) => {
    await launchSession(input)
    return null
  })
  orca.panels.handle('session.rename', async ({ worktreeId, key, name }) => {
    await renameSession(worktreeId, key, name)
    return null
  })
  const workflows = workflowRunner(orca)
  orca.panels.handle('workflows.load', async () => {
    const [list, projects, looks] = await Promise.all([workflows.load(), workflowProjects(), projectLooks(log)])
    return { workflows: list, projects: projects.map((project) => ({ ...project, ...looks.get(project.id) })) }
  })
  orca.panels.handle('workflow.start', ({ id }) => workflows.start(id))
  orca.panels.handle('workflow.show', ({ id }) => workflows.show(id))
  orca.panels.handle('workflow.stop', ({ id }) => workflows.stop(id))
  orca.panels.handle('workflow.save', async (input) => workflows.save(input, await workflowProjects()))
  orca.panels.handle('workflow.delete', ({ id }) => workflows.delete(id))
  orca.panels.handle('workflows.reorder', ({ ids }) => workflows.reorder(ids))
  orca.panels.handle('feedback.about', () => feedbackAbout(run, log))
  orca.panels.handle('feedback.send', (input) => sendFeedback(run, log, input))
  orca.panels.handle('star.given', () => isStarred(run))
  orca.panels.handle('star.add', () => addStar(run, log))

  orca.hooks.on('agent.launch.before', async (event, next) => {
    if (process.platform === 'win32' || !parseIssueLaunch(event.command)) {
      return undefined
    }
    const command = applyIssueTemplate(event.command, readTemplates(await orca.storage.get(TEMPLATES_KEY)))
    return command ? next({ ...event, command }) : undefined
  })
}
