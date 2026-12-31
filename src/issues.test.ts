// Reads of real `orca` and `gh` output shapes, trimmed to the fields used.
import { assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  activeProjectId,
  agentIcon,
  loadErrorMessage,
  createArgs,
  BOARDS_QUERY,
  fetchPages,
  fitBoards,
  fitList,
  graphqlArgs,
  ISSUES_QUERY,
  MAX_PAGES,
  NO_BOARDS,
  nextCursor,
  PAGE_SIZE,
  shareInFlight,
  parseBoards,
  parseRepoIssues,
  botsOf,
  chatIdOf,
  looksByWorktree,
  openSessions,
  sessionsFor,
  terminalHandleFor,
  worktreeName
} from './issues'

const ID_42 = 'repo1::/work/issue-42-add-dark-mode'
const list = JSON.stringify({
  result: {
    worktrees: [
      { id: 'repo1::/work/main', projectId: 'github:acme/web', displayName: 'main', linkedIssue: null },
      {
        id: ID_42,
        projectId: 'github:acme/web',
        displayName: 'issue-42-add-dark-mode',
        path: '/work/issue-42-add-dark-mode',
        branch: 'refs/heads/issue-42-add-dark-mode',
        linkedIssue: 42,
        isArchived: false
      },
      { id: 'repo1::/work/old', projectId: 'github:acme/web', linkedIssue: 12, isArchived: true },
      { id: 'repo2::/work/docs-15', projectId: 'github:acme/docs', linkedIssue: 15 }
    ]
  }
})
const ps = (activeId: string | null) =>
  JSON.stringify({
    result: {
      worktrees: [
        { worktreeId: 'repo1::/work/main', isActive: activeId === 'repo1::/work/main', agents: [] },
        {
          worktreeId: ID_42,
          isActive: activeId === ID_42,
          agents: [
            // Reviews the main session delegated are listed first: the one still working nests under it, the finished one drops off.
            { paneKey: 'tab2:leaf2', parentPaneKey: 'structured-agent-session-s1:leaf1', agentType: 'codex', conversationName: 'swe-review #42' },
            { paneKey: 'tab5:leaf5', parentPaneKey: 'structured-agent-session-s1:leaf1', agentType: 'codex', state: 'working', conversationName: 'swe-review #43' },
            { paneKey: 'structured-agent-session-s1:leaf1', parentPaneKey: null, agentType: 'claude', state: 'working', conversationName: ' Add dark mode toggle ' },
            { paneKey: 'tab3:leaf3', agentType: 'codex', prompt: 'Complete   https://github.com/acme/web/issues/42' },
            { paneKey: 'tab4:leaf4', agentType: 'codex', hasLivePty: false, conversationName: 'Closed terminal' }
          ]
        }
      ]
    }
  })

test('GraphQL failures and missing repositories do not become an empty issue list', () => {
  for (const response of [
    { errors: [{ message: 'Missing project scope' }], data: { repository: { issues: { nodes: [] } } } },
    { data: { repository: null } }
  ]) {
    assert.throws(() => parseRepoIssues([JSON.stringify(response)]))
  }
  assert.deepEqual(parseRepoIssues([JSON.stringify({ data: { repository: { issues: { nodes: [] } } } })]), {
    issues: [], viewer: null
  })
})

test('the issues query asks for nothing that needs the read:project scope; boards come separately', () => {
  for (const part of ['projectsV2', 'projectItems', 'ProjectV2']) {
    assert.equal(ISSUES_QUERY.includes(part), false)
    assert.ok(BOARDS_QUERY.includes(part))
  }
})

test('a board query refused for scope fails on its own, leaving the issues to parse', () => {
  const refused = {
    errors: [{ type: 'INSUFFICIENT_SCOPES', message: "The 'projectsV2' field requires one of the following scopes: ['read:project']" }]
  }
  assert.throws(() => parseBoards([JSON.stringify(refused)]))
  const issues = JSON.stringify({ data: { repository: { issues: { nodes: [{ number: 5, title: 'Fix', url: 'u5' }] } } } })
  assert.equal(parseRepoIssues([issues]).issues[0]?.number, 5)
})

test('a failed load says what to fix', () => {
  assert.match(loadErrorMessage({ message: 'spawn gh ENOENT', notFound: true }, 'gh'), /not found/)
  assert.match(loadErrorMessage({ message: 'gh: Bad credentials (HTTP 401)' }, 'gh'), /gh auth login/)
  assert.match(loadErrorMessage({ message: 'To get started with GitHub CLI, please run:  gh auth login' }, 'gh'), /not signed in/)
  assert.equal(
    loadErrorMessage({ message: "gh: Could not resolve to a Repository with the name 'acme/web'." }, 'gh'),
    "GitHub could not load the issues: Could not resolve to a Repository with the name 'acme/web'."
  )
  assert.match(loadErrorMessage({ message: 'connect ECONNREFUSED' }, 'orca'), /Orca CLI/)
})

test('the active project is the project of the worktree selected in the sidebar', () => {
  assert.equal(activeProjectId(ps(ID_42), list), 'github:acme/web')
  assert.equal(activeProjectId(ps(null), list), null)
})

test('each live worktree linked to an issue of the project becomes its session, with its branch, open top-level agents and working subagents', () => {
  assert.deepEqual(sessionsFor('github:acme/web', list, ps(null)), {
    42: {
      worktreeId: ID_42,
      name: 'issue-42-add-dark-mode',
      branch: 'issue-42-add-dark-mode',
      working: true,
      workingKey: 'tab5:leaf5',
      agents: [
        {
          key: 'structured-agent-session-s1:leaf1',
          title: 'Add dark mode toggle',
          agent: 'claude',
          chat: true,
          working: true,
          subagents: [{ key: 'tab5:leaf5', title: 'swe-review #43', agent: 'codex', chat: false, working: true, subagents: [] }]
        },
        { key: 'tab3:leaf3', title: 'Complete https://github.com/acme/web/issues/42', agent: 'codex', chat: false, working: false, subagents: [] }
      ]
    }
  })
})

test('a terminal session focuses the live terminal in its tab and pane; a chat has none', () => {
  const list = JSON.stringify({
    result: {
      terminals: [
        { handle: 'term_old', tabId: 'tab3', leafId: 'leaf3', orphaned: true },
        { handle: 'term_gone', tabId: 'tab3', leafId: 'leaf3', connected: false },
        { handle: 'term_other', tabId: 'tab3', leafId: 'leaf9', connected: true },
        { handle: 'term_live', tabId: 'tab3', leafId: 'leaf3', connected: true, orphaned: false }
      ]
    }
  })
  assert.equal(terminalHandleFor(list, 'tab3:leaf3'), 'term_live')
  assert.equal(terminalHandleFor(list, 'tab4:leaf4'), null)
  assert.equal(terminalHandleFor(list, 'structured-agent-session-s1:leaf1'), null)
  assert.equal(terminalHandleFor(JSON.stringify({ result: {} }), 'tab3:leaf3'), null)
  assert.deepEqual([chatIdOf('structured-agent-session-s1:leaf1'), chatIdOf('tab3:leaf3')], ['s1', null])
})

test('Start creates a top-level worktree linked to the issue, sending the prompt to the agent', () => {
  const issue = { number: 159, title: 'Settings page - Show the saved theme on reload' }
  assert.equal(worktreeName(issue), 'issue-159-settings-page-show-the')
  assert.deepEqual(createArgs({ projectId: 'github:acme/web', issue, agent: 'claude', prompt: 'Do #159' }), [
    'worktree', 'create', '--project', 'github:acme/web', '--name', 'issue-159-settings-page-show-the',
    '--issue', '159', '--no-parent', '--json', '--agent', 'claude', '--prompt', 'Do #159'
  ])
  assert.equal(createArgs({ projectId: 'github:acme/web', issue, agent: null, prompt: 'x' }).includes('--agent'), false)
})

test('reads issues with their people, milestone, type and own board fields, and the boards fields and states', () => {
  const field = (name: string) => ({ name })
  const json = JSON.stringify({
    data: {
      viewer: { login: 'octocat' },
      repository: {
        issues: {
          nodes: [
            {
              number: 42,
              title: 'Add dark mode',
              url: 'https://github.com/acme/web/issues/42',
              author: { login: 'octocat' },
              assignees: { nodes: [{ login: 'octocat' }] },
              milestone: { title: 'v1.0' },
              issueType: { name: 'Task' },
              labels: { nodes: [{ name: 'ui' }] },
              projectItems: {
                nodes: [
                  {
                    project: { id: 'closed-board' },
                    fieldValues: { nodes: [{ name: 'Archived', field: field('Status') }] }
                  },
                  {
                    project: { id: 'open-board' },
                    fieldValues: {
                      nodes: [
                        { text: 'Add dark mode', field: field('Title') },
                        { name: 'Ready', field: field('Status') },
                        { name: 'XS', field: field('Size') },
                        { number: 3, field: field('Estimate') },
                        {}
                      ]
                    }
                  },
                  { project: { id: 'open-board' }, fieldValues: { nodes: [{ name: 'Done', field: field('Status') }] } }
                ]
              }
            },
            { number: 70, title: 'Off the board', url: 'u70', author: null, labels: { nodes: [] } },
            { number: 7, title: '' }
          ]
        },
        owner: {
          projectsV2: {
            nodes: [
              {
                id: 'open-board',
                closed: false,
                fields: {
                  nodes: [
                    { name: 'Title', dataType: 'TITLE' },
                    { name: 'Status', dataType: 'SINGLE_SELECT' },
                    { name: 'Size', dataType: 'SINGLE_SELECT' },
                    { name: 'Estimate', dataType: 'NUMBER' },
                    { name: 'Labels', dataType: 'LABELS' }
                  ]
                },
                field: { options: [{ name: 'Backlog' }, { name: 'Ready' }] }
              },
              { id: 'closed-board', closed: true, fields: { nodes: [{ name: 'Old', dataType: 'TEXT' }] }, field: { options: [{ name: 'Archived' }] } }
            ]
          }
        }
      }
    }
  })
  assert.deepEqual(parseRepoIssues([json]), {
    issues: [
      {
        number: 42,
        title: 'Add dark mode',
        url: 'https://github.com/acme/web/issues/42',
        labels: ['ui'],
        assignees: ['octocat'],
        author: 'octocat',
        milestone: 'v1.0',
        type: 'Task'
      },
      { number: 70, title: 'Off the board', url: 'u70', labels: [], assignees: [], author: null, milestone: null, type: null }
    ],
    viewer: 'octocat'
  })
  assert.deepEqual(parseBoards([json]), {
    fields: ['Status', 'Size', 'Estimate'],
    states: ['Backlog', 'Ready'],
    values: { 7: {}, 42: { Status: 'Ready', Size: 'XS', Estimate: '3' }, 70: {} }
  })
})

// A page of ISSUES_QUERY or BOARDS_QUERY output: the given issue numbers, then the next cursor if any.
const page = (numbers: number[], next: string | null, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    data: {
      viewer: { login: 'octocat' },
      repository: {
        issues: {
          pageInfo: { hasNextPage: next !== null, endCursor: next },
          nodes: numbers.map((number) => ({
            number,
            title: `Issue ${number}`,
            url: `u${number}`,
            assignees: { nodes: number === 1 ? [{ login: 'octocat' }] : [] },
            projectItems: { nodes: [{ project: { id: 'board' }, fieldValues: { nodes: [{ name: `S${number}`, field: { name: 'Status' } }] } }] }
          }))
        },
        ...extra
      }
    }
  })

test('both queries page through the open issues by cursor', () => {
  for (const query of [ISSUES_QUERY, BOARDS_QUERY]) {
    assert.ok(query.includes('$cursor: String'))
    assert.ok(query.includes('after: $cursor'))
    assert.ok(query.includes('pageInfo { hasNextPage endCursor }'))
  }
  assert.equal(nextCursor(page([1], 'c1')), 'c1')
  assert.equal(nextCursor(page([1], null)), null)
  // A response without pageInfo is the last page.
  assert.equal(nextCursor(JSON.stringify({ data: { repository: { issues: { nodes: [] } } } })), null)
})

test('loads every page in turn, starting without a cursor', async () => {
  const pages: Record<string, string> = { '': page([300, 299], 'c1'), c1: page([200, 199], 'c2'), c2: page([1], null) }
  const asked: (string | null)[] = []
  const loaded = await fetchPages(async (cursor) => {
    asked.push(cursor)
    return pages[cursor ?? '']!
  })
  assert.deepEqual(asked, [null, 'c1', 'c2'])
  assert.equal(loaded.truncated, false)
  // The oldest issue, past the first page, is in the list and found by the filters' data.
  const { issues, viewer } = parseRepoIssues(loaded.pages)
  assert.deepEqual(issues.map((i) => i.number), [300, 299, 200, 199, 1])
  assert.deepEqual(issues.find((i) => i.number === 1)?.assignees, ['octocat'])
  assert.equal(viewer, 'octocat')
})

test('stops at the page limit and says the list is cut short', async () => {
  let calls = 0
  const loaded = await fetchPages(async () => page([++calls], `c${calls}`), { maxPages: 3 })
  assert.equal(calls, 3)
  assert.deepEqual(loaded, { pages: [page([1], 'c1'), page([2], 'c2'), page([3], 'c3')], truncated: true })
  // Exactly as many pages as the limit, the last without a next page, is the whole list.
  calls = 0
  const whole = await fetchPages(async () => (++calls, page([calls], calls < 3 ? `c${calls}` : null)), { maxPages: 3 })
  assert.equal(whole.truncated, false)
  // The README promises 2,000.
  assert.equal(PAGE_SIZE * MAX_PAGES, 2000)
})

test('a load still paging past the deadline stops with what it has and says the list is cut short', async () => {
  let clock = 0
  let calls = 0
  const slow = fetchPages(
    async (cursor) => {
      calls++
      clock += 15000
      return page([calls], `c${calls}${cursor ?? ''}`)
    },
    { deadlineMs: 40000, now: () => clock }
  )
  // 15 s a page: three pages land by 45 s, and the fourth is never asked for.
  assert.deepEqual((await slow).truncated, true)
  assert.equal((await slow).pages.length, 3)
  assert.equal(calls, 3)
})

test('each page asks gh for the next cursor, the first without one', () => {
  assert.deepEqual(graphqlArgs('acme/web', 'Q', null), ['api', 'graphql', '-f', 'owner=acme', '-f', 'name=web', '-f', 'query=Q'])
  assert.deepEqual(graphqlArgs('acme/web', 'Q', 'Y3Vyc29y=='), [
    'api', 'graphql', '-f', 'owner=acme', '-f', 'name=web', '-f', 'cursor=Y3Vyc29y==', '-f', 'query=Q'
  ])
})

test('a load asked for again while it runs is shared, and a later one starts afresh', async () => {
  const started: string[] = []
  let finish: (value: string) => void = () => {}
  const load = shareInFlight((key) => {
    started.push(key)
    return new Promise<string>((resolve) => (finish = resolve))
  })
  const first = load('issues acme/web')
  const again = load('issues acme/web')
  assert.equal(first, again)
  finish('done')
  assert.equal(await again, 'done')
  void load('issues acme/web')
  assert.deepEqual(started, ['issues acme/web', 'issues acme/web'])
  // A failed load is not kept either.
  const failing = shareInFlight(async () => Promise.reject(new Error('gh failed')))
  await assert.rejects(failing('k'))
  await assert.rejects(failing('k'))
})

test('a failed page fails the whole load instead of showing part of the list', async () => {
  const refused = JSON.stringify({ errors: [{ message: 'rate limited' }] })
  await assert.rejects(fetchPages(async (cursor) => (cursor ? refused : page([2], 'c1'))))
  await assert.rejects(fetchPages(async (cursor) => (cursor ? Promise.reject(new Error('timeout')) : page([2], 'c1'))))
})

test('board values come from every page, with the boards from the first', () => {
  const owner = {
    owner: { projectsV2: { nodes: [{ id: 'board', closed: false, fields: { nodes: [{ name: 'Status', dataType: 'SINGLE_SELECT' }] }, field: { options: [{ name: 'S1' }] } }] } }
  }
  assert.deepEqual(parseBoards([page([2], 'c1', owner), page([1], null, owner)]), {
    fields: ['Status'],
    states: ['S1'],
    values: { 1: { Status: 'S1' }, 2: { Status: 'S2' } }
  })
  assert.deepEqual(parseBoards([]), NO_BOARDS)
})

test('an answer too large for Orca drops the oldest issues and their board values, and says so', () => {
  const issues = Array.from({ length: 50 }, (_, i) => ({
    number: 50 - i, title: 'x'.repeat(150), url: `u${50 - i}`, labels: ['a', 'b'], assignees: [], author: 'me', milestone: null, type: null
  }))
  const list = { kind: 'ready' as const, project: { id: 'p', repo: 'acme/web', name: 'Web' }, issues, sessions: {}, viewer: null, truncated: false }
  assert.equal(fitList(list), list)
  const fitted = fitList(list, 4000)
  assert.ok(new TextEncoder().encode(JSON.stringify(fitted)).length <= 4000)
  assert.equal(fitted.truncated, true)
  assert.ok(fitted.issues.length > 10 && fitted.issues.length < 50)
  assert.equal(fitted.issues[0]?.number, 50)
  const board = { fields: ['Status'], states: [], values: Object.fromEntries(issues.map((i) => [i.number, { Status: 'In progress' }])) }
  assert.equal(fitBoards(board), board)
  const fittedBoard = fitBoards(board, 600)
  assert.ok(new TextEncoder().encode(JSON.stringify(fittedBoard)).length <= 600)
  assert.ok(fittedBoard.values[50] && !fittedBoard.values[1])
  assert.equal(fittedBoard.truncated, true)
  assert.equal(fitBoards(board).truncated, undefined)
})

test('the panel and the files it imports use no Node modules, which its frame cannot load', () => {
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) {
      return
    }
    seen.add(file)
    const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')
    assert.equal(/from\s+['"]node:/.test(source), false, `${file} imports a Node module`)
    for (const [, relative] of source.matchAll(/from\s+['"](\.[\w./-]+)['"]/g)) {
      visit(`${join(dirname(file), relative!)}.ts`)
    }
  }
  visit('panel/main.ts')
  assert.ok(seen.has('issues.ts') && seen.has('workflows/shared.ts'))
})

test('every agent icon ships with the plugin, and other agents have none', () => {
  for (const agent of ['claude', 'codex']) {
    readFileSync(new URL(`../${agentIcon(agent)}`, import.meta.url))
  }
  assert.equal(agentIcon('claude-agent-teams'), agentIcon('claude'))
  assert.equal(agentIcon('gemini'), null)
  assert.equal(agentIcon(null), null)
})

test('sessions and bots are unread as Orca marks them, but not at work, and an Orca that does not say marks none', () => {
  const agent = (paneKey: string, activity?: object, state = 'done') => ({ paneKey, state, conversationName: paneKey, activity })
  const ps = JSON.stringify({ result: { worktrees: [
    { worktreeId: 'w', repo: 'Web', unread: false, agents: [agent('t1:a', { unread: true }), agent('t2:b', { unread: false }), agent('t3:c'), agent('t4:d', { unread: true }, 'working'), agent('t5:e', { unread: true }, 'blocked')] },
    { worktreeId: 'folder:1', repo: 'Bots', displayName: 'Helper', botHome: true, unread: true, agents: [] },
    { worktreeId: 'folder:2', repo: 'Bots', displayName: 'Sweeper', botHome: true, agents: [] }
  ] } })
  assert.deepEqual(openSessions(ps).map((s) => [s.key, s.unread]), [['t1:a', true], ['t2:b', undefined], ['t3:c', undefined], ['t4:d', undefined], ['t5:e', true]])
  assert.deepEqual(botsOf(ps).map((bot) => [bot.name, bot.unread]), [['Helper', true], ['Sweeper', undefined]])
})

test('every open session shows, with an issue or without, and holds its place as agents change state', () => {
  const agent = (paneKey: string, state: string, more = {}) => ({ paneKey, state, agentType: 'claude', conversationName: `Task ${paneKey}`, ...more })
  const rows = (state: string) => [
    { worktreeId: 'r1::/web', repo: 'Web', displayName: 'main', branch: 'refs/heads/main', sortOrder: 1, agents: [agent('t2:b', state), agent('t1:a', 'blocked'), agent('t3:c', 'done', { hasLivePty: false })] },
    { worktreeId: 'r1::/web-42', repo: 'Web', displayName: 'issue-42', branch: 'refs/heads/issue-42', linkedIssue: 42, sortOrder: 2, agents: [agent('t4:d', 'working'), agent('t5:e', 'working', { parentPaneKey: 't4:d' }), agent('t6:f', 'done', { parentPaneKey: 't4:d' }), agent('t6:g', 'working', { parentPaneKey: 't6:f' })] },
    { worktreeId: 'folder:1', repo: 'Notes', displayName: 'Vault', branch: null, sortOrder: 9, agents: [agent('t7:g', 'done')] },
    { worktreeId: 'folder:2', repo: 'Bots', displayName: 'Helper', bot: 'bot-1', botHome: true, path: '/bots/helper', hostId: 'local', sortOrder: 1, agents: [agent('t8:h', 'working'), agent('t8:k', 'done', { conversationForked: true }), agent('t8:l', 'working', { prompt: 'Tidy-up: tidy your memory using your chats. Orca started this background run. You have no tools' }), agent('t8:m', 'done', { prompt: 'Look around: find what is waiting on your owner.\n\nOrca started this background run. This run only reads.' })] },
    { worktreeId: 'folder:3', repo: 'Bots', displayName: 'Sweeper', bot: 'bot-2', botHome: true, path: '/bots/sweeper', hostId: 'server-1', sortOrder: 2, agents: [] },
    { worktreeId: 'folder:4', repo: 'Bots', displayName: 'Old', bot: 'bot-3', botHome: true, isArchived: true, agents: [] },
    { worktreeId: 'r2::/made', repo: 'API', displayName: 'made', bot: 'bot-1', agents: [agent('t9:i', 'working', { parentPaneKey: 't8:h' }), agent('t9:j', 'blocked', { parentPaneKey: 't9:i' })] }
  ]
  const open = (state: string) => openSessions(JSON.stringify({ result: { worktrees: rows(state) } }))
  assert.deepEqual(
    open('working').map((s) => [s.key, s.state, s.project, s.workspace, s.branch, s.issue, s.subagents.map((a) => a.key)]),
    [
      ['t9:i', 'working', 'API', 'made', null, null, ['t9:j']],
      ['t8:h', 'working', 'Bots', 'Helper', null, null, []],
      ['t8:k', 'idle', 'Bots', 'Helper', null, null, []],
      ['t7:g', 'idle', 'Notes', 'Vault', null, null, []],
      ['t4:d', 'working', 'Web', 'issue-42', 'issue-42', 42, ['t5:e', 't6:g']],
      ['t1:a', 'waiting', 'Web', 'main', 'main', null, []],
      ['t2:b', 'working', 'Web', 'main', 'main', null, []]
    ]
  )
  // The project's icon comes by its id, as names can repeat; a folder outside any project has none.
  const web = { id: 'github:acme/web', color: '#f6c945' }
  const looks = looksByWorktree(JSON.stringify({ result: { worktrees: [{ id: 'r1::/web', projectId: web.id }, { id: 'r2::/made', projectId: 'repo:gone' }] } }), new Map([[web.id, web]]))
  const looked = openSessions(JSON.stringify({ result: { worktrees: rows('done') } }), new Map(), looks)
  assert.deepEqual(looked.filter((s) => s.projectLook).map((s) => [s.key, s.projectLook]), [['t1:a', web], ['t2:b', web]])
  assert.deepEqual(open('done').map((s) => s.key), open('working').map((s) => s.key))
  // Orca opens a terminal session's own tab, but only the workspace of a chat, which may show another tab.
  const chat = (id: string) => ({ paneKey: `structured-agent-session-${id}:p`, agentType: 'claude' })
  const otherTabs = (agents: object[], liveTerminalCount: number, tabs?: number) =>
    openSessions(JSON.stringify({ result: { worktrees: [{ worktreeId: 'w', repo: 'Web', agents, liveTerminalCount }] } }), new Map(tabs ? [['w', tabs]] : [])).map((s) => s.otherTabs)
  assert.deepEqual([otherTabs([chat('1')], 0), otherTabs([chat('1'), chat('2')], 0), otherTabs([chat('1')], 1), otherTabs([chat('1'), { paneKey: 't1:a' }], 1)], [[false], [true, true], [true], [true, false]])
  assert.deepEqual([otherTabs([chat('1')], 0, 3), otherTabs([chat('1')], 1, 1)], [[true], [false]], 'files and browser pages are tabs too, and a terminal without a tab is none')
  assert.deepEqual(open('done').filter((s) => s.bot).map((s) => s.key), ['t8:h'], 'a fork of a bot is not the bot')
  assert.deepEqual(open('done').filter((s) => s.forked).map((s) => s.key), ['t8:k'])
  assert.deepEqual(botsOf(JSON.stringify({ result: { worktrees: rows('done') } })), [{ worktreeId: 'folder:3', name: 'Sweeper', folder: null }, { worktreeId: 'folder:2', name: 'Helper', folder: '/bots/helper' }])
})
