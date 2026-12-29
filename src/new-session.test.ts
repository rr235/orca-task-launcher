import { assert, test } from 'orca/testing'
import { branchName, launchArgs, sessionChoices } from './new-session'

const json = (key: string, rows: object[]) => JSON.stringify({ result: { [key]: rows } })

test('a session can start in every workspace on this computer, main checkout first, with the default agent chosen', () => {
  const list = json('worktrees', [
    { id: 'r1::/fix', projectId: 'p1', displayName: 'fix' },
    { id: 'r1::/web', projectId: 'p1', displayName: 'main', isMainWorktree: true, hostId: 'local' },
    { id: 'r1::/old', projectId: 'p1', displayName: 'old', isArchived: true },
    { id: 'r2::/far', projectId: 'p2', displayName: 'main', hostId: 'ssh:1' },
    { id: 'r3::/notes', projectId: 'p3', displayName: 'Notes', isMainWorktree: true }
  ])
  const projects = json('projects', [{ id: 'p1', displayName: 'Web ', kind: 'git' }, { id: 'p2', displayName: 'Far' }, { id: 'p3', displayName: 'Notes', kind: 'folder' }])
  const agents = json('agents', [{ id: 'codex', name: 'Codex' }, { id: 'claude', name: 'Claude', default: true }])
  assert.deepEqual(sessionChoices(projects, list, json('worktrees', [{ worktreeId: 'r1::/fix', isActive: true }]), agents, new Map([['p1', { id: 'p1', color: '#14b8a6' }]])), {
    projects: [{ id: 'p1', color: '#14b8a6', name: 'Web', workspaces: [{ id: 'r1::/web', name: 'main' }, { id: 'r1::/fix', name: 'fix' }] }, { id: 'p3', name: 'Notes', folder: true, workspaces: [{ id: 'r3::/notes', name: 'Notes' }] }],
    agents: [{ id: 'codex', name: 'Codex' }, { id: 'claude', name: 'Claude' }],
    workspaceId: 'r1::/fix',
    agent: 'claude'
  })
})

test('a blank first message starts the agent without one, and any other is one value', () => {
  assert.deepEqual(launchArgs({ target: { workspaceId: 'r1::/web' }, agent: 'claude', surface: 'chat', prompt: ' ' }), ['agent', 'launch', '--worktree', 'id:r1::/web', '--agent', 'claude', '--surface', 'chat', '--focus', '--json'])
  assert.ok(launchArgs({ target: { workspaceId: 'w' }, agent: 'claude', surface: 'terminal', prompt: ' --force is ignored ' }).join(' ').includes('--surface terminal --prompt=--force is ignored --focus'))
})

test('a new branch gets a workspace of its own, under the name typed', () => {
  assert.deepEqual(launchArgs({ target: { projectId: 'p1', branch: 'feat/dark mode' }, agent: 'claude', surface: 'chat', prompt: 'Go' }), [
    'worktree', 'create', '--project', 'p1', '--host', 'local', '--name', 'feat-dark-mode', '--branch', 'feat/dark-mode', '--no-parent', '--agent', 'claude', '--surface', 'chat', '--prompt=Go', '--activate', '--json'
  ])
  assert.deepEqual([' --help ', 'a..b//c?', 'a@{b/.c.lock.', '~/'].map(branchName), ['help', 'a.b/c', 'a-{b/c', ''])
  assert.throws(() => launchArgs({ target: { projectId: 'p1', branch: ' / ' }, agent: 'claude', surface: 'chat', prompt: '' }), /needs a name/)
})
