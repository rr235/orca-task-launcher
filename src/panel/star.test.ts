import { assert, test } from 'orca/testing'
import type { run } from '../cli'
import { addStar, isStarred } from '../star'
import { held, openStore } from './testing'
import { footView, popoverView } from './view'

const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const PATH = ['api', 'user/starred/rr235/orca-task-radar', '--hostname', 'github.com', '--silent']
const failing = (error: object) => (() => Promise.reject(Object.assign(new Error('failed'), error))) as typeof run

test('only the button gives a star, once, and its popover then says thanks', async () => {
  const answer = held<null>()
  const panel = openStore({ 'star.given': () => false, 'star.add': () => answer.promise })
  const { store } = panel
  const added = () => panel.calls.filter(([name]) => name === 'star.add').length
  store.set({ popover: 'star' })
  assert.match(popoverView(store.state), /data-action="star-add"[^>]* disabled/, 'not before it is known')
  await store.star.load()
  assert.match(words(popoverView(store.state)), /^Support Task Radar If you find it useful, add a star to its GitHub repository\. Star on GitHub Not now$/)
  assert.equal(added(), 0)
  const first = store.star.add()
  assert.equal(await store.star.add(), false)
  answer.resolve(null)
  assert.equal(await first, true)
  assert.equal(added(), 1)
  assert.match(words(popoverView(store.state)), /You starred Task Radar\. Thank you! Done Open on GitHub$/)
  assert.match(footView(store.state), /data-value="star"[^]*data-value="feature"[^]*data-value="bug"/)
  panel.stop()
})

test('a star that failed says why, and can be given again or on GitHub', async () => {
  const panel = openStore({ 'star.given': () => false, 'star.add': () => 'gh is not signed in.' })
  panel.store.set({ popover: 'star' })
  await panel.store.star.load()
  assert.equal(await panel.store.star.add(), false)
  assert.match(words(popoverView(panel.store.state)), /gh is not signed in\. Star on GitHub Open on GitHub$/)
  panel.stop()
})

test('the star is looked up and given with gh, for this repo', async () => {
  const calls: string[][] = []
  const ok = (async (_: string, args: string[]) => (calls.push(args), '')) as typeof run
  assert.deepEqual([await isStarred(ok), await addStar(ok, () => {})], [true, null])
  assert.deepEqual(calls, [PATH, [...PATH, '--method', 'PUT']])
  assert.equal(await isStarred(failing({ message: 'gh: Not Found (HTTP 404)' })), false)
  assert.match((await addStar(failing({ notFound: true }), () => {}))!, /was not found/)
  assert.equal(await addStar(failing({ message: 'gh: Forbidden (HTTP 403)' }), () => {}), 'GitHub did not add the star: Forbidden (HTTP 403)')
})
