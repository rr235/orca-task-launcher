import { assert, test } from 'orca/testing'
import { activeFilters, filterOptions, groupChoices, groupIssues, ME, NONE, noFilters, sortChoices, sortIssues, titleParts, visibleIssues, type Filters, type ListInput } from './list'
import { BOARD, issue, ISSUES, NO_BOARDS, SESSION } from './testing'

const input = (filters: Partial<Filters> = {}, change: Partial<ListInput> = {}): ListInput => ({ issues: ISSUES, sessions: { 2: SESSION }, board: BOARD, viewer: 'octocat', filters: { ...noFilters(), ...filters }, search: '', ...change })
const numbers = (list: ListInput) => visibleIssues(list).map((i) => i.number)

test('values of one filter are alternatives, filters add up, and every picked label is required', () => {
  assert.deepEqual(numbers(input({ status: ['=Backlog', NONE] })), [3, 1])
  assert.deepEqual(numbers(input({ status: ['=Backlog', NONE], type: ['=Feature'] })), [3])
  assert.deepEqual(numbers(input({ labels: ['=ui', '=app:web'] })), [3])
  assert.deepEqual(numbers(input({ labels: ['=ui', '=bug'] })), [])
  assert.deepEqual(numbers(input({ assignee: [ME] })), [3])
  assert.deepEqual(numbers(input({ session: ['=Working'] })), [2])
  assert.deepEqual(numbers(input({ session: ['=Idle'] })), [])
})

test('a label named like a control is a label', () => {
  const odd = issue(9, { labels: ['*none'], type: '*none' })
  assert.deepEqual(numbers(input({ type: ['=*none'] }, { issues: [odd, ...ISSUES] })), [9])
  assert.deepEqual(numbers(input({ type: [NONE] }, { issues: [odd, ...ISSUES] })), [1])
})

test('the search needs every word, in the number, title or labels', () => {
  assert.deepEqual(numbers(input({}, { search: ' SAFARI bug ' })), [2])
  assert.deepEqual(numbers(input({}, { search: '#3' })), [3])
  assert.deepEqual(numbers(input({}, { search: 'safari ui' })), [])
})

test('without boards a saved Status filter waits, and nothing groups or sorts by board fields', () => {
  const list = input({ status: ['=Ready'], type: ['=Task'] }, { board: NO_BOARDS })
  assert.deepEqual(numbers(list), [2])
  assert.deepEqual(activeFilters(list.filters, NO_BOARDS), [['type', '=Task']])
  assert.deepEqual(groupChoices(NO_BOARDS).map(([key]) => key), ['type', 'none'])
  assert.deepEqual(sortChoices(NO_BOARDS).map(([key]) => key), ['newest', 'oldest'])
  assert.deepEqual(groupIssues(ISSUES, 'status', list).map((g) => g.name), [null])
  assert.deepEqual(sortIssues(ISSUES, 'size', NO_BOARDS).map((i) => i.number), [3, 2, 1])
})

test('a filter counts what each value would show under the other filters, and keeps a picked value at zero', () => {
  const options = (key: 'status' | 'labels' | 'assignee', list: ListInput) => filterOptions(key, list).map((o) => [o.name, o.count, o.picked])
  assert.deepEqual(options('status', input({ status: ['=Backlog'], type: ['=Task'] })), [['In progress', 1, false], ['Backlog', 0, true], ['No status', 0, false]])
  assert.deepEqual(options('labels', input({ labels: ['=ui'] })), [['a11y', 1, false], ['bug', 0, false], ['ui', 1, true], ['app:web', 1, false]])
  assert.deepEqual(options('assignee', input()), [['Assigned to me', 1, false], ['octocat', 1, false], ['No assignee', 2, false]])
  assert.deepEqual(options('assignee', input({ assignee: ['=gone'] })).find(([name]) => name === 'gone'), ['gone', 0, true])
})

test('statuses run from the furthest, sizes from the smallest, and issues without one come last', () => {
  const list = input()
  assert.deepEqual(groupIssues(ISSUES, 'status', list).map((g) => [g.name, g.issues.length]), [['In progress', 1], ['Backlog', 1], ['No status', 1]])
  assert.deepEqual(groupIssues(ISSUES, 'size', list).map((g) => g.name), ['XS', 'L', 'No size'])
  assert.deepEqual(sortIssues(ISSUES, 'size', BOARD).map((i) => i.number), [2, 3, 1])
  assert.deepEqual(sortIssues(ISSUES, 'oldest', BOARD).map((i) => i.number), [1, 2, 3])
})

test('a title splits only where it says so', () => {
  assert.deepEqual(titleParts('Copilot Feature - Evals - A question set - and more'), { area: 'Copilot Feature', name: 'Evals', body: 'A question set - and more' })
  assert.deepEqual(titleParts('fix: the picker'), { area: 'fix', name: 'The picker', body: '' })
  for (const title of ['Dark mode - toggle', 'Crash: a: b', 'See https://example.com', 'A very long sentence that ends in: a list']) {
    assert.deepEqual(titleParts(title), { area: '', name: title, body: '' })
  }
})
