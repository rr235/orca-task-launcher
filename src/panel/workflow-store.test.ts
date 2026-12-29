import { assert, test } from 'orca/testing'
import type { WorkflowInput, WorkflowStatus } from '../protocol'
import { held, openStore, settle } from './testing'
import type { Store } from './store'
import { draftProblem, type WorkflowState } from './workflow-store'
import { popoverView } from './view'
import { colorPicker, manageButton, workflowBody } from './workflow-view'

const workflow = (id: string, change: Partial<WorkflowStatus> = {}): WorkflowStatus => ({ id, name: `Run ${id}`, steps: ['bun run dev'], projectId: 'web', url: null, up: false, terminal: null, ...change })
const PROJECTS = [{ id: 'web', name: 'Web', path: '/w/web' }, { id: 'docs', name: 'Docs', path: '/w/docs' }, { id: 'far', name: 'Far', path: null }]

type Opened = ReturnType<typeof openStore> & { workflows: Store['workflows']; state: WorkflowState }

/** Runs `check` on an open panel whose worker keeps `list`, and closes the panel after it. */
async function withWorkflows(list: WorkflowStatus[], check: (panel: Opened) => unknown, kept = new Map<string, unknown>()): Promise<void> {
  let saved = list
  const panel = openStore(
    {
      'workflows.load': () => ({ workflows: saved, projects: PROJECTS }),
      'workflow.start': ({ id }: { id: string }) => {
        saved = saved.map((w) => (w.id === id ? { ...w, up: true } : w))
        return null
      },
      'workflow.stop': ({ id }: { id: string }) => {
        saved = saved.map((w) => (w.id === id ? { ...w, up: false } : w))
        return null
      },
      'workflow.save': (input: WorkflowInput) => {
        saved = [...saved.filter((w) => w.id !== input.id), workflow(input.id ?? 'new', { name: input.name, steps: input.steps })]
        return null
      },
      'workflows.reorder': ({ ids }: { ids: string[] }) => {
        saved = ids.map((id) => saved.find((w) => w.id === id)!)
        return null
      }
    },
    kept
  )
  try {
    await settle()
    await check({ ...panel, workflows: panel.store.workflows, state: panel.store.state.workflows })
  } finally {
    panel.stop()
  }
}

test('Run and Stop show the state the next read finds, and a failure stays until the next try', () =>
  withWorkflows([workflow('a')], async ({ workflows, state, answers }) => {
    const started = workflows.start('a')
    assert.match(workflowBody(state), /aria-busy="true"/)
    await started
    assert.match(workflowBody(state), /data-action="wf-stop" data-value="a"/)
    answers['workflow.stop'] = () => Promise.reject(new Error('gone'))
    await workflows.stop('a')
    await workflows.load()
    assert.equal(state.error, 'Could not stop Run a.')
    assert.deepEqual(state.pending, {})
  }))

test('a new workflow is checked and saved', () =>
  withWorkflows([workflow('a')], async ({ workflows, state, calls }) => {
    workflows.edit(null, 'far')
    assert.equal(state.draft?.projectId, '', 'it has no checkout to run in')
    workflows.editDraft({ projectId: 'web' })
    await workflows.save()
    assert.equal(state.formError, 'Enter a command name.')
    workflows.editDraft({ name: 'Build', steps: ['', 'bun run build'], url: 'not an address' })
    assert.equal(draftProblem(state.draft!), 'Enter a web address such as localhost:3000.')
    workflows.editDraft({ url: '' })
    await workflows.save()
    assert.equal(calls.filter(([name]) => name === 'workflow.save').length, 1)
    assert.deepEqual([state.draft, state.list?.length], [null, 2])
  }))

test('a refused save keeps the form open with the reason', () =>
  withWorkflows([workflow('a')], async ({ workflows, state, answers, store }) => {
    store.set({ popover: 'command:a' })
    answers['workflow.save'] = () => Promise.reject(Object.assign(new Error('Plugin x failed with invalid_params: Stop it first.'), { code: 'invalid_params' }))
    workflows.edit('a')
    await workflows.save()
    assert.deepEqual([store.state.popover, state.formError, state.saving], ['command:a', 'Stop it first.', false])
    assert.match(popoverView(store.state), /role="alert">Stop it first\./)
  }))

test('an unsaved form survives reopening, and one that was closed waits until it is asked for', () =>
  withWorkflows([workflow('a')], async ({ workflows, store, kept }) => {
    store.set({ popover: 'command:a' })
    workflows.edit('a')
    workflows.editDraft({ steps: ['half a comm'] })
    await withWorkflows([workflow('a')], (again) => {
      assert.match(popoverView(again.store.state), /Edit command[^]*half a comm/)
      again.store.set({ popover: null })
    }, kept)
    await withWorkflows([workflow('a')], (again) => {
      assert.equal(popoverView(again.store.state), '')
      again.store.set({ popover: 'command:a' })
      again.workflows.edit('a')
      assert.match(popoverView(again.store.state), /half a comm/)
    }, kept)
  }))

test('a form closed with nothing changed, or cancelled, starts afresh, after the panel reopened too', () =>
  withWorkflows([workflow('a')], async ({ workflows, store, state, kept }) => {
    const open = (projectId: string) => {
      store.set({ popover: 'command:' })
      workflows.edit(null, projectId)
    }
    open('web')
    await withWorkflows([workflow('a')], (again) => {
      again.store.set({ popover: null })
      assert.equal(again.state.draft, null)
    }, new Map(kept))
    store.set({ popover: null })
    open('docs')
    assert.equal(state.draft?.projectId, 'docs')
    workflows.editDraft({ name: 'Build' })
    store.set({ popover: 'command:a' })
    assert.equal(popoverView(store.state), '', 'not the draft of the other form')
    workflows.edit('a')
    assert.match(popoverView(store.state), /Edit command[^]*Delete/)
    workflows.editDraft({ name: 'Other' })
    workflows.close()
    assert.deepEqual([store.state.popover, state.draft], [null, null])
  }))

test('each form keeps its own unsaved draft, after the panel reopened too', () =>
  withWorkflows([workflow('a')], async ({ workflows, store, state, kept }) => {
    const open = (panel: { store: Store }, id: string) => {
      panel.store.set({ popover: `command:${id}` })
      panel.store.workflows.edit(id || null, 'web')
    }
    open({ store }, '')
    workflows.editDraft({ name: 'Build' })
    open({ store }, 'a')
    workflows.editDraft({ name: 'Other' })
    await withWorkflows([workflow('a')], async (again) => {
      open(again, '')
      assert.equal(again.state.draft?.name, 'Build')
      await again.workflows.setColor('a', 'green')
      open(again, 'a')
      assert.deepEqual([again.state.draft?.name, again.state.draft?.color], ['Other', 'green'])
      again.workflows.close()
      open(again, 'a')
      assert.equal(again.state.draft?.name, 'Run a', 'a cancelled draft is gone')
    }, kept)
    open({ store }, '')
    assert.equal(state.draft?.name, 'Build')
  }))

test('another form opened during a save stays open', () =>
  withWorkflows([workflow('a')], async ({ workflows, store, state, answers }) => {
    const save = held<null>()
    answers['workflow.save'] = () => save.promise
    store.set({ popover: 'command:a' })
    workflows.edit('a')
    const saving = workflows.save()
    store.set({ popover: 'command:' })
    workflows.edit(null, 'web')
    save.resolve(null)
    assert.equal(await saving, true)
    assert.deepEqual([store.state.popover, state.draft?.projectId, state.draft?.id], ['command:', 'web', undefined])
  }))

test('a picked colour shows at once and saves only the colour, and a refused one goes back with the reason', () =>
  withWorkflows([workflow('a', { color: 'blue', url: 'http://localhost:1' }), workflow('b')], async ({ workflows, state, calls, answers }) => {
    answers['workflow.save'] = () => null
    const saving = workflows.setColor('a', 'green')
    assert.equal(state.list?.[0]?.color, 'green')
    assert.match(workflowBody(state), /wf-symbol[^]*?tone-green[^]*?wf-symbol[^]*?tone-gray/)
    await saving
    assert.deepEqual(calls.filter(([name]) => name === 'workflow.save').map(([, input]) => input), [{ id: 'a', name: 'Run a', steps: ['bun run dev'], projectId: 'web', color: 'green' }])
    assert.equal(state.list?.[0]?.color, 'blue', 'what the worker kept')
    answers['workflow.save'] = () => Promise.reject(new Error('gone'))
    await workflows.setColor('a', 'gray')
    assert.deepEqual([state.list?.[0]?.color, state.error], ['blue', 'Could not save the colour of Run a.'])
    await workflows.setColor('b', 'gray')
    assert.equal(calls.filter(([name]) => name === 'workflow.save').length, 2, 'the same colour is not saved again')
  }))

test('Edit is only in the manage view, which its form leaves open', () =>
  withWorkflows([workflow('a', { color: 'blue' })], async ({ workflows, state }) => {
    assert.equal(/command:a/.test(workflowBody(state)), false)
    assert.match(manageButton(state), /Manage commands/)
    assert.equal(manageButton({ ...state, list: [] }), '')
    assert.match(workflowBody(state, 'a'), /data-value="color:a" aria-expanded="true"/)
    workflows.set({ mode: 'manage' })
    assert.match(workflowBody(state, null, 'a'), /data-value="command:a" aria-expanded="true"/)
    workflows.edit('a')
    workflows.close()
    assert.equal(state.mode, 'manage')
    assert.match(colorPicker(state, 'a') ?? '', /data-value="blue"[^>]*aria-pressed="true"/)
    assert.equal(colorPicker(state, 'gone'), null)
  }))

test('moving saves the whole order, and the ends stay put', () =>
  withWorkflows([workflow('a'), workflow('b'), workflow('c')], async ({ workflows, state, calls }) => {
    await workflows.move('c', 0)
    await workflows.move('c', -1)
    assert.deepEqual(state.list?.map((w) => w.id), ['c', 'a', 'b'])
    assert.deepEqual(calls.filter(([name]) => name === 'workflows.reorder').map(([, input]) => input), [{ ids: ['c', 'a', 'b'] }])
  }))

test('a move made while an earlier one is read back stays', () =>
  withWorkflows([workflow('a'), workflow('b'), workflow('c')], async ({ workflows, state, answers }) => {
    const load = answers['workflows.load']!
    const first = held<null>()
    answers['workflows.load'] = (input) => {
      const early = load(input)
      answers['workflows.load'] = () => new Promise(() => {})
      return first.promise.then(() => early)
    }
    void workflows.move('a', 1)
    await settle()
    void workflows.move('a', 2)
    first.resolve(null)
    await settle()
    assert.deepEqual(state.list?.map((w) => w.id), ['b', 'c', 'a'])
  }))

test('a save that ends late leaves the form opened since alone, and still says when it failed', () =>
  withWorkflows([workflow('a')], async ({ workflows, state, answers }) => {
    const save = held<null>()
    answers['workflow.save'] = () => save.promise.then(() => Promise.reject(new Error('gone')))
    workflows.edit('a')
    const saving = workflows.save()
    workflows.close()
    workflows.edit(null, 'web')
    workflows.editDraft({ name: 'Build' })
    save.resolve(null)
    assert.equal(await saving, false)
    assert.deepEqual([state.draft?.name, state.formError, state.error], ['Build', null, 'Could not save Run a.'])
  }))

test('a saved command is shown as text', () =>
  withWorkflows([workflow('a', { name: '<b>x</b>', steps: ['echo "<script>"'], url: 'http://localhost:1"', up: true })], async ({ state }) => {
    const html = workflowBody(state)
    assert.equal(/<b>x|<script>|:1""/.test(html), false)
    assert.match(html, /Show terminal/)
  }))
