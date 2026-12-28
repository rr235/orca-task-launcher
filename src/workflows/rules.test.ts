import { assert, test } from 'orca/testing'
import { execFileSync } from 'node:child_process'
import type { Workflow, WorkflowProject } from '../protocol'
import { listenerPids, listenersInFolder, portOf, printedUrl, orcaVariables, processFolders, processParent, relearnedUrl, runningProblem, saveWorkflow, storedWorkflows } from './rules'
import { normalUrl, rerunCommand, runCommand } from './shared'

test('finds the address a dev server printed, preferring its Local line', () => {
  // Vite, after another service printed its own address first.
  assert.equal(printedUrl(['Supabase API URL: http://127.0.0.1:54321', '  ➜  Local:   http://localhost:5173/', '  ➜  Network: use --host']), 'http://localhost:5173')
  // Without a Local line, the last address printed.
  assert.equal(printedUrl(['db on http://127.0.0.1:54322', 'ready on http://0.0.0.0:3100.']), 'http://localhost:3100')
  assert.equal(printedUrl(['compiling...']), null)
  assert.equal(printedUrl(['Local: http://tenant.app.localhost:3000/']), 'http://tenant.app.localhost:3000')
  // A rerun in the same terminal: its Local line comes last.
  assert.equal(printedUrl(['  ➜  Local:   http://localhost:3410/', 'stopped', '  ➜  Local:   http://localhost:3411/']), 'http://localhost:3411')
  // A start's printed address replaces the stored one only when the port moved.
  assert.equal(relearnedUrl('http://demo.localhost:3100', 'http://localhost:3100'), 'http://demo.localhost:3100')
  assert.equal(relearnedUrl('http://127.0.0.1:3410/concepts', 'http://localhost:3410'), 'http://127.0.0.1:3410/concepts')
  assert.equal(relearnedUrl('http://localhost:3410', 'http://localhost:3411'), 'http://localhost:3411', 'the port was taken, so it moved')
  assert.equal(relearnedUrl(null, 'http://localhost:5173'), 'http://localhost:5173')
  assert.equal(portOf('http://demo.localhost:3100'), 3100)
  assert.equal(portOf('https://example.com:3100'), null, 'a remote address is never probed on localhost')
  assert.equal(portOf(null), null)
})

const PROJECT_LIST: WorkflowProject[] = [
  { id: 'p-web', name: 'Web', path: '/c/web' },
  { id: 'p-api', name: 'API', path: '/c/api' },
  { id: 'p-cloud', name: 'Cloud only', path: null }
]
const WEB: Workflow = { id: 'web', name: 'Web', steps: ['bun run dev'], projectId: 'p-web', path: '/c/web', url: 'http://localhost:3000' }

test('reads stored workflows, skips what is not one, and runs steps in order', () => {
  assert.deepEqual(storedWorkflows(undefined), [])
  assert.deepEqual(storedWorkflows([WEB, null, { id: 1 }, { ...WEB, steps: [] }]), [WEB])
})

test('each step runs as a whole after the one before succeeds, in the folder of the project', () => {
  assert.equal(runCommand(['bun install', 'bun run dev 2>&1 | tee log']), 'bun install && bun run dev 2>&1 | tee log', 'a plain step is typed as it is')
  const output = (command: string) => execFileSync('/bin/sh', ['-c', `${command}; true`], { encoding: 'utf8' })
  assert.equal(output(runCommand(['false', "echo it\\'s; echo ran", 'true || true', 'echo ran'])), '')
  assert.equal(output(runCommand(['true # why', 'true &', 'echo one\necho two', 'echo ran'])), 'one\ntwo\nran\n')
  assert.equal(output(rerunCommand('/', ['pwd; pwd'])), '/\n/\n')
  assert.equal(output(rerunCommand("/it's gone", ['echo a; echo ran'])), '')
})

test('saves steps without empty ones, and new steps forget a printed address', () => {
  const linked = [WEB]
  const two = saveWorkflow(linked, { id: 'web', name: 'Web', steps: ['bun install', ' ', 'bun run dev'], projectId: 'p-web' }, PROJECT_LIST, 'x')[0]
  assert.deepEqual([two.steps, two.url], [['bun install', 'bun run dev'], null])
  const reordered = saveWorkflow([{ ...two, url: 'http://localhost:3000' }], { id: 'web', name: 'Web', steps: ['bun run dev', 'bun install'], projectId: 'p-web' }, PROJECT_LIST, 'x')[0]
  assert.equal(reordered.url, null, 'a new order is a new command')
  assert.throws(() => saveWorkflow(linked, { name: 'Web', steps: [' ', ''], projectId: 'p-web' }, PROJECT_LIST, 'x'))
  assert.throws(() => saveWorkflow(linked, { name: 'Web', steps: [], projectId: 'p-web' }, PROJECT_LIST, 'x'))
})

test('saves a new or changed workflow, forgetting what no longer holds', () => {
  const linked = [WEB]
  const added = saveWorkflow(linked, { name: ' Docs ', steps: ['bun run docs'], projectId: 'p-api' }, PROJECT_LIST, 'docs-1')
  assert.deepEqual(added[1], { id: 'docs-1', name: 'Docs', steps: ['bun run docs'], projectId: 'p-api', path: '/c/api', url: null, urlTyped: false })
  // A new name keeps the address.
  const renamed = saveWorkflow(linked, { id: 'web', name: 'Site', steps: ['bun run dev'], projectId: 'p-web' }, PROJECT_LIST, 'x')[0]
  assert.deepEqual([renamed.name, renamed.url], ['Site', 'http://localhost:3000'])
  // A new command or project forgets the address.
  assert.equal(saveWorkflow(linked, { id: 'web', name: 'Web', steps: ['bun run start'], projectId: 'p-web' }, PROJECT_LIST, 'x')[0].url, null)
  const moved = saveWorkflow(linked, { id: 'web', name: 'Web', steps: ['bun run dev'], projectId: 'p-api' }, PROJECT_LIST, 'x')[0]
  assert.deepEqual([moved.path, moved.url], ['/c/api', null])
  // A typed address wins, even over a new command; an empty one means read it at the next Run.
  const typed = saveWorkflow(linked, { id: 'web', name: 'Web', steps: ['bun run start'], projectId: 'p-web', url: 'localhost:4000/' }, PROJECT_LIST, 'x')[0]
  assert.deepEqual([typed.url, typed.urlTyped], ['http://localhost:4000', true])
  // The form sends back the address it showed: a printed one stays printed, so the next Run learns it again.
  const shown = saveWorkflow(linked, { id: 'web', name: 'Site', steps: ['bun run dev'], projectId: 'p-web', url: 'http://localhost:3000' }, PROJECT_LIST, 'x')[0]
  assert.deepEqual([shown.url, shown.urlTyped], ['http://localhost:3000', false])
  const token = printedUrl(['http://localhost:8888/?token=abc']) as string
  assert.equal(saveWorkflow([{ ...WEB, url: token }], { id: 'web', name: 'Site', steps: ['bun run dev'], projectId: 'p-web', url: token }, PROJECT_LIST, 'x')[0].urlTyped, false)
  const rerun = saveWorkflow(linked, { id: 'web', name: 'Web', steps: ['bun run start'], projectId: 'p-web', url: 'http://localhost:3000' }, PROJECT_LIST, 'x')[0]
  assert.equal(rerun.url, null, 'a printed address shown back still goes with a new command')
  const kept = saveWorkflow([typed], { id: 'web', name: 'Web', steps: ['bun run dev'], projectId: 'p-web', url: 'http://localhost:4000' }, PROJECT_LIST, 'x')[0]
  assert.deepEqual([kept.url, kept.urlTyped], ['http://localhost:4000', true], 'a typed one stays typed, even with a new command')
  assert.equal(saveWorkflow(linked, { id: 'web', name: 'Web', steps: ['bun run dev'], projectId: 'p-web', url: ' ' }, PROJECT_LIST, 'x')[0].url, null)
  assert.equal(saveWorkflow(linked, { name: 'New', steps: ['x'], projectId: 'p-web', url: 'https://app.localhost:3100/a/' }, PROJECT_LIST, 'n')[1].url, 'https://app.localhost:3100/a')
  assert.equal(normalUrl('localhost:5173/#/admin'), 'http://localhost:5173#/admin', 'a page of an app that routes by hash')
  assert.throws(() => saveWorkflow(linked, { name: 'Web', steps: ['x'], projectId: 'p-web', url: 'ftp://x' }, PROJECT_LIST, 'x'))
  assert.throws(() => saveWorkflow(linked, { name: 'Web', steps: [' '], projectId: 'p-web' }, PROJECT_LIST, 'x'))
  assert.throws(() => saveWorkflow(linked, { name: 'Web', steps: ['x'], projectId: 'p-cloud' }, PROJECT_LIST, 'x'))
})

test('saves a colour of the panel, and keeps it unless another is sent', () => {
  const save = (list: Workflow[], change: object) => saveWorkflow(list, { id: 'web', name: 'Web', steps: ['bun run dev'], projectId: 'p-web', ...change }, PROJECT_LIST, 'x')
  assert.equal(saveWorkflow([], { name: 'Docs', steps: ['x'], projectId: 'p-web', color: 'amber' }, PROJECT_LIST, 'd')[0].color, 'amber')
  assert.ok(!('color' in save([WEB], {})[0]), 'none until one is picked')
  for (const color of ['', 'red', '#fff', 'constructor', null]) {
    assert.throws(() => save([WEB], { color }), /one of these colours/)
  }
  const violet = save([WEB], { color: 'violet' })
  assert.equal(save(violet, { name: 'Site' })[0].color, 'violet', 'kept when not sent')
  assert.equal(save(violet, { color: 'gray' })[0].color, 'gray')
  assert.deepEqual(storedWorkflows(violet), violet, 'read back as saved')
})

test('saves a stacked layout, keeps it unless sent, and stores nothing for side by side', () => {
  const linked = [WEB]
  const input = { id: 'web', name: 'Web', steps: ['bun run dev'], projectId: 'p-web' }
  const stacked = saveWorkflow(linked, { ...input, layout: 'stacked' }, PROJECT_LIST, 'x')
  assert.equal(stacked[0].layout, 'stacked')
  assert.equal(stacked[0].url, 'http://localhost:3000', 'the address stays')
  assert.equal(saveWorkflow(stacked, input, PROJECT_LIST, 'x')[0].layout, 'stacked', 'kept when not sent')
  assert.ok(!('layout' in saveWorkflow(stacked, { ...input, layout: 'side-by-side' }, PROJECT_LIST, 'x')[0]))
  assert.equal(saveWorkflow([], { name: 'Docs', steps: ['x'], projectId: 'p-web', layout: 'stacked' }, PROJECT_LIST, 'd')[0].layout, 'stacked')
  assert.throws(() => saveWorkflow(linked, { ...input, layout: 'diagonal' as never }, PROJECT_LIST, 'x'), /side-by-side or stacked/)
})

test('saves a new tab beside the layout it leaves unused, and stores nothing when off', () => {
  const linked = [WEB]
  const input = { id: 'web', name: 'Web', steps: ['bun run dev'], projectId: 'p-web' }
  const own = saveWorkflow(linked, { ...input, layout: 'stacked', newTab: true }, PROJECT_LIST, 'x')
  assert.deepEqual([own[0].layout, own[0].newTab], ['stacked', true])
  assert.equal(saveWorkflow(own, input, PROJECT_LIST, 'x')[0].newTab, true, 'kept when not sent')
  const off = saveWorkflow(own, { ...input, newTab: false }, PROJECT_LIST, 'x')[0]
  assert.ok(!('newTab' in off))
  assert.equal(off.layout, 'stacked', 'the split chosen before comes back')
  assert.equal(saveWorkflow([], { name: 'Docs', steps: ['x'], projectId: 'p-web', newTab: true }, PROJECT_LIST, 'd')[0].newTab, true)
})

test('reads a server process and the terminal it was started in', () => {
  assert.deepEqual(listenerPids('12320\n12320\n\n1\n'), [12320], 'once each, never launchd')
  assert.deepEqual(listenerPids(''), [])
  // Whose port it is: a listener of another service on the same port is never the workflow's.
  const folders = processFolders('p101\nfcwd\nn/c/kb\np102\nfcwd\nn/c/kb/apps/web\np103\nfcwd\nn/c/kb-other\n')
  assert.deepEqual([...folders], [[101, '/c/kb'], [102, '/c/kb/apps/web'], [103, '/c/kb-other']])
  assert.equal(listenersInFolder([101, 102], folders, '/c/kb'), true, 'the folder and one below it')
  assert.equal(listenersInFolder([101, 103], folders, '/c/kb'), false, 'a sibling folder with the same prefix')
  assert.equal(listenersInFolder([104], folders, '/c/kb'), false, 'a folder lsof could not read')
  assert.equal(listenersInFolder([], folders, '/c/kb'), false, 'nothing listens')
  assert.deepEqual(processParent('  27643 ttys004\n'), { ppid: 27643, detached: false })
  assert.equal(processParent('1 ??').detached, true, 'a macOS daemon')
  assert.equal(processParent('1 ?').detached, true, 'a Linux daemon')
  assert.equal(processParent('1 ??').ppid, null, 'the walk ends at launchd')
})

test('keeps only the two Orca variables from an environment', () => {
  const variables = orcaVariables(
    [
      '5 bun run kb:ui TERM=xterm HOME=/u ORCA_TERMINAL_HANDLE=term_old ORCA_PANE_KEY=tab1:leaf1 SECRET=x',
      '6 node serve.mjs HOME=/u',
      '7 echo xORCA_PANE_KEY=tab9:leaf9'
    ].join('\n')
  )
  assert.deepEqual([...variables], [
    [5, { paneKey: 'tab1:leaf1', handle: 'term_old' }],
    [6, { paneKey: null, handle: null }],
    [7, { paneKey: null, handle: null }]
  ])
})

test('a running workflow permits metadata edits but must stop before removal or execution changes', () => {
  const web = WEB
  assert.equal(runningProblem(web, { ...web, name: 'Website', color: 'green', url: 'http://localhost:4000' }), null)
  assert.equal(runningProblem(web, undefined), 'Stop Web before removing it.')
  for (const change of [{ steps: ['bun run build'] }, { projectId: 'p-api' }, { path: '/moved/checkout' }]) {
    assert.equal(runningProblem(web, { ...web, ...change }), 'Stop Web before changing its steps or project.')
  }
})
