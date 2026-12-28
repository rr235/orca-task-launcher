import { assert, test } from 'orca/testing'
import { commandRunning, foregroundCommands, listenerPids, listenersInFolder, orcaVariables, processFolders, processParent } from './processes'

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

test('reads foreground commands from the process list, excluding shells and prompt helpers', () => {
  const list = ['68562 ttys001 S+ bun', '64961 ttys001 S /u/.cache/gitstatus/gitstatusd', '64434 ttys001 S+ -zsh', '700 ?? Ss+ node'].join('\n')
  assert.deepEqual(foregroundCommands(list), [68562], 'not a background helper, a shell or a daemon')
  const variables = new Map([[68562, { paneKey: 'tab1:leaf1', handle: 'term_kb' }]])
  assert.equal(commandRunning(variables, 'tab1:leaf1', 'term_x'), true, 'by pane')
  assert.equal(commandRunning(variables, null, 'term_kb'), true, 'by handle')
  assert.equal(commandRunning(variables, 'tab1:leaf10', 'term_other'), false)
  assert.equal(commandRunning(new Map(), 'tab1:leaf1', 'term_kb'), false)
})
