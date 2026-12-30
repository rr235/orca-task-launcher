// Puts the panel on the page: draws the state, and turns presses, typing, keys and drags into store calls.
import { isFeedback, type FeedbackType } from '../feedback-forms'
import { noFilters, type FilterKey, type GroupKey, type SortKey } from './list'
import { morph } from './morph'
import { NEW_BRANCH, type NewSessionKey } from './new-session-store'
import { createStore, editingCommand, ISSUES_PER_PAGE, menuRow, type FieldTone, type LocalStore, type Popover, type Section } from './store'
import type { Surface } from '../protocol'
import type { Tone } from '../tones'
import { bodyView, footView, headView, popoverView } from './view'

const head = document.getElementById('head') as HTMLElement
const body = document.getElementById('body') as HTMLElement
const foot = document.getElementById('foot') as HTMLElement
const scrollbar = document.getElementById('scrollbar') as HTMLElement
const pop = document.getElementById('pop') as HTMLElement
const announcer = document.getElementById('announce') as HTMLElement
const find = (selector: string): HTMLElement | null => document.querySelector<HTMLElement>(selector)
const focus = (element: HTMLElement | null | undefined): void => element?.focus({ preventScroll: true })
/** Moves focus only when the control that had it is gone, never from where the person went meanwhile. */
const focusIfLost = (element: HTMLElement | null | undefined): void => {
  if (document.activeElement === document.body) {
    focus(element)
  }
}
const announce = (text: string): void => void (announcer.textContent = text)
const animates = (): boolean => matchMedia('(prefers-reduced-motion: no-preference)').matches

const local: LocalStore = {
  get(key) {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null')
    } catch {
      return null
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // Without room or storage, the panel works and forgets.
    }
  }
}

// Twice the largest size one shows at, for sharp screens.
const THUMBNAIL_PX = 52
/** The middle square of the picture, small enough to keep between openings. */
async function thumbnail(url: string): Promise<string> {
  const image = new Image()
  image.src = url
  await image.decode()
  const side = Math.min(image.naturalWidth, image.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = THUMBNAIL_PX
  const context = canvas.getContext('2d') as CanvasRenderingContext2D
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, THUMBNAIL_PX, THUMBNAIL_PX)
  return canvas.toDataURL('image/webp', 0.85)
}

const store = createStore({ orca, local, changed: draw, thumbnail })
const { state, workflows, newSession, feedback, star } = store

// ---- drawing ----

const drawn = new Map<HTMLElement, string>()
function show(element: HTMLElement, html: string): void {
  if (drawn.get(element) !== html) {
    drawn.set(element, html)
    morph(element, html)
  }
}

const attributeQuery = (element: Element, names: string[]): string => names.map((name) => (element.hasAttribute(name) ? `[${name}="${CSS.escape(element.getAttribute(name) as string)}"]` : '')).join('')

/** Finds the control again after its element was replaced: the same one, else its issue's or workflow's own. */
function refocus(before: Element, row: string | null): void {
  const same = before.hasAttribute('data-action') ? find(attributeQuery(before, ['data-action', 'data-value', 'data-part', 'data-filter'])) : null
  const inRow = row ? find(`[data-key="${CSS.escape(row)}"] :is([data-key="session"], [data-key="run"], .wf-main, .issue-title)`) : null
  focus(same ?? inRow)
}

/** Shows the theme picked in the panel over Orca's, which is a class on the same element. */
function showTheme(): void {
  const { theme } = state.saved
  const { dataset, classList } = document.documentElement
  if (theme === (dataset.theme ?? null)) {
    return
  }
  // Colours that fade on hover would lag behind the background, so nothing fades while the theme changes.
  classList.add('switching')
  if (theme) {
    dataset.theme = theme
  } else {
    delete dataset.theme
  }
  void getComputedStyle(document.body).color
  requestAnimationFrame(() => requestAnimationFrame(() => classList.remove('switching')))
}

function draw(): void {
  showTheme()
  const before = document.activeElement
  const row = before?.closest('.issue, .wf-item')?.getAttribute('data-key') ?? null
  show(head, headView(state))
  show(body, bodyView(state))
  show(foot, footView(state))
  show(pop, popoverView(state))
  place()
  placeScrollbar()
  if (before && before !== document.body && !before.isConnected) {
    refocus(before, row)
  }
}

const thumbHeight = (): number => Math.max(28, body.clientHeight ** 2 / body.scrollHeight)
/** Puts the list's scrollbar where the list is scrolled to. */
function placeScrollbar(): void {
  const hidden = body.scrollHeight - body.clientHeight
  scrollbar.hidden = hidden < 1
  if (hidden >= 1) {
    const height = thumbHeight()
    scrollbar.style.height = `${height}px`
    scrollbar.style.transform = `translateY(${body.offsetTop + ((body.clientHeight - height) * body.scrollTop) / hidden}px)`
  }
}

/** Hangs the list of a choice in a form under its button, or above it where there is more room. */
function placeList(): void {
  const list = pop.querySelector<HTMLElement>('.list-pop')
  const button = find('.new-choice[aria-expanded="true"]')?.getBoundingClientRect()
  if (list && button) {
    list.style.maxHeight = ''
    list.style.minWidth = `${Math.max(180, button.width)}px`
    const [above, below] = [button.top - 5 - 10, innerHeight - 10 - (button.bottom + 5)]
    const up = list.offsetHeight > below && above > below
    const height = Math.min(list.offsetHeight, up ? above : below)
    list.style.maxHeight = `${height}px`
    list.style.top = `${up ? button.top - 5 - height : button.bottom + 5}px`
    list.style.left = `${Math.max(11, Math.min(button.left, innerWidth - 11 - list.offsetWidth))}px`
  }
}

const listOpen = (): boolean => newSession.state.list !== null || state.workflows.choosingProject
function hideList(): void {
  newSession.set({ list: null })
  workflows.set({ choosingProject: false })
}
/** Closes the open list of a form, with focus back on its button. */
function closeList(change?: () => void): void {
  const value = find('.new-choice[aria-expanded="true"]')?.dataset.value
  change?.()
  hideList()
  focus(find(`.new-choice[data-value="${value}"]`))
}
const focusList = (): void => focus(pop.querySelector<HTMLElement>('.list-pop [aria-pressed="true"]') ?? pop.querySelector<HTMLElement>('.list-pop button'))

/** Where the pointer opened the menu of a session. */
let menuAt = { x: 0, y: 0 }
/** Hangs the popover under the control that opened it, inside the panel, or a menu at the pointer. */
function place(): void {
  const menu = pop.querySelector<HTMLElement>('.session-pop')
  if (menu) {
    menu.style.left = `${Math.max(8, Math.min(menuAt.x, innerWidth - menu.offsetWidth - 8))}px`
    menu.style.top = `${Math.max(8, Math.min(menuAt.y, innerHeight - menu.offsetHeight - 8))}px`
    return
  }
  const popover = pop.querySelector<HTMLElement>('.pop')
  const anchor = find('[data-action="popover"][aria-expanded="true"]')
  if (popover && anchor) {
    const least = head.offsetHeight + 8
    const button = anchor.getBoundingClientRect()
    popover.style.maxHeight = ''
    const [above, below] = [button.top - 7 - least, innerHeight - 10 - (button.bottom + 7)]
    // Rounded up: a fraction of a pixel short, it would show a scrollbar.
    const height = Math.ceil(popover.getBoundingClientRect().height)
    // Above its button only when it does not fit below and has more room there.
    const up = height > below && above > below
    const top = Math.max(least, up ? button.top - 7 - height : Math.min(button.bottom + 7, innerHeight - 265))
    popover.style.top = `${top}px`
    popover.style.maxHeight = `${(up ? button.top - 7 : innerHeight - 10) - top}px`
  }
  placeList()
}

/** The open section's title stays over the top of the list. */
const titleHeight = (): number => body.querySelector<HTMLElement>('.section > header')?.offsetHeight ?? 0
/** What scrolls the row: the commands have a list of their own. */
const scrollerOf = (row: Element): Element => row.closest('.wf-list') ?? body
function inView(row: Element): boolean {
  const [box, place] = [scrollerOf(row).getBoundingClientRect(), row.getBoundingClientRect()]
  return place.bottom > box.top && place.top < box.bottom
}

// While a row or a section opens, the list follows only the part of it that would be cut off at the bottom, and stops
// at the first scroll, press or key.
let stopFollowing = (): void => {}
function follow(selector: string): void {
  stopFollowing()
  const row = find(selector)
  // The commands' section is pinned, so it opens in view.
  if (!row?.matches('.expanded, #body .section')) {
    return
  }
  const scroller = scrollerOf(row)
  const [above, below] = row.matches('.section') ? [0, 0] : [(scroller === body ? titleHeight() : 0) + 6, 6]
  const controller = new AbortController()
  const watcher = new ResizeObserver(() => {
    const [box, place] = [scroller.getBoundingClientRect(), row.getBoundingClientRect()]
    const hidden = Math.min(place.bottom - box.bottom + below, place.top - box.top - above)
    if (hidden > 0.5) {
      scroller.scrollTop += hidden
    }
  })
  const timer = setTimeout(() => stopFollowing(), 350)
  stopFollowing = () => {
    watcher.disconnect()
    controller.abort()
    clearTimeout(timer)
    stopFollowing = () => {}
  }
  for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    scroller.addEventListener(name, () => stopFollowing(), { signal: controller.signal, passive: true })
  }
  watcher.observe(row)
}

// ---- actions ----

const issueOf = (value: string) => (state.list?.kind === 'ready' ? state.list.issues.find((i) => i.number === Number(value)) : undefined)
const openUrl = (url: string): void => void orca.shell?.openExternal(url).catch(() => announce('Could not open the link.'))

/** The part of a session's row that opens it. */
const rowOf = (row: string): HTMLElement | null => find(`[data-menu="${CSS.escape(row)}"] > :is(.favourite-main, .open-main)`)

/** Ends the renaming; `refocus` puts focus back on the row, unless the person has gone elsewhere. */
function endRename(save: boolean, refocus = true): void {
  const { renaming } = state
  if (save) {
    void store.saveRename()
  } else {
    store.set({ renaming: null })
  }
  if (renaming && refocus) {
    focus(rowOf(renaming.row))
  }
}

function closePopover(refocusTrigger = true): void {
  const { popover } = state
  if (popover) {
    store.set({ popover: null, toneOf: null })
    if (refocusTrigger) {
      const row = menuRow(popover)
      focus(row === null ? find(`[data-action="popover"][data-value="${CSS.escape(popover)}"]`) : rowOf(row))
    }
  }
}

function openPopover(name: Exclude<Popover, null>): void {
  store.set({ popover: name, toneOf: null })
  if (name === 'new-session') {
    void newSession.load()
  }
  if (isFeedback(name)) {
    void loadFeedback()
  }
  if (name === 'star') {
    void star.load()
  }
  const command = editingCommand(name)
  if (command !== null) {
    workflows.edit(command || null, state.project?.id)
  }
  const text = name === 'prompt' ? pop.querySelector('textarea') : pop.querySelector<HTMLInputElement>('.wf-name-field, [data-feedback="title"]')
  focus(text ?? pop.querySelector<HTMLElement>('.pick-project[aria-pressed="true"]') ?? pop.querySelector('button'))
  text?.setSelectionRange(text.value.length, text.value.length)
}

async function startSession(): Promise<void> {
  if (await newSession.start()) {
    if (state.popover === 'new-session') {
      closePopover()
    }
    announce('Session started.')
    void store.check()
  }
}

/** Looks up the account, without which the form gives way to what to do about it. */
async function loadFeedback(): Promise<void> {
  await feedback.load()
  if (isFeedback(state.popover)) {
    focusIfLost(pop.querySelector<HTMLElement>('[data-feedback="title"], .primary'))
  }
}

async function sendFeedback(type: FeedbackType): Promise<void> {
  if (await feedback.send(type)) {
    announce('Issue created.')
  }
  if (state.popover === type) {
    focusIfLost(pop.querySelector<HTMLElement>('.primary'))
  }
}

async function addStar(): Promise<void> {
  if (await star.add()) {
    announce('Star added.')
  }
  if (state.popover === 'star') {
    focusIfLost(pop.querySelector<HTMLElement>('.primary'))
  }
}

function toggleDetails(number: number): void {
  store.toggleOpen(number)
  follow(`[data-n="${number}"]`)
}

function insertVariable(name: string): void {
  const text = pop.querySelector('textarea')
  if (text) {
    const space = /\S$/.test(text.value.slice(0, text.selectionStart)) ? ' ' : ''
    text.setRangeText(`${space}{{${name}}}`, text.selectionStart, text.selectionEnd, 'end')
    text.focus()
    store.editTemplate(text.value)
  }
}

/** Moves a favourite or a command to the place of another row of its list, and slides the rows to their new places. */
function moveRow(row: HTMLElement, over: HTMLElement): void {
  const rows = () => [...(row.parentElement?.querySelectorAll<HTMLElement>(':scope > .sortable') ?? [])]
  const before = new Map(rows().map((one) => [one, one.getBoundingClientRect().top]))
  const [id, target] = [row.dataset.item ?? '', over.dataset.item ?? '']
  if (row.matches('.favourite')) {
    store.moveFavourite(id, state.saved.favourites.indexOf(target))
  } else {
    void workflows.move(id, state.workflows.list?.findIndex((w) => w.id === target) ?? -1)
  }
  if (animates()) {
    for (const one of rows()) {
      const shift = (before.get(one) ?? 0) - one.getBoundingClientRect().top
      if (shift) {
        one.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], { duration: 190, easing: 'cubic-bezier(.16,1,.3,1)' })
      }
    }
  }
  announce(`${row.querySelector('.favourite-title, .wf-name')?.textContent ?? ''} moved to position ${rows().indexOf(row) + 1}.`)
}

/** Moves a row one place up or down, with focus still on its control. */
function stepRow(row: HTMLElement, by: -1 | 1): void {
  const over = by < 0 ? row.previousElementSibling : row.nextElementSibling
  const focused = document.activeElement as HTMLElement | null
  if (over?.matches('.sortable')) {
    moveRow(row, over as HTMLElement)
    focus(focused)
    row.scrollIntoView({ block: 'nearest' })
  }
}

/** The button the open form was opened with. */
const formOpener = (): string => `[data-action="popover"][data-value="${CSS.escape(state.popover ?? '')}"]`

async function saveWorkflows(request: () => Promise<boolean>, done: string): Promise<void> {
  const opener = formOpener()
  const saved = await request()
  if (saved) {
    announce(done)
    // A deleted command's row is gone.
    focusIfLost(find(opener) ?? find('[data-action="popover"][data-value="command:"]'))
  }
  // The section shows the new command, or what went wrong after the form was closed.
  if (editingCommand(state.popover) === null && !state.saved.openSections.includes('workflows')) {
    toggleSection('workflows')
  }
}

const searchField = (): HTMLInputElement | null => document.querySelector('[data-input="search"]')
/** Where focus goes when a filter's button is gone: inside the open popover, else the search. */
const filterFocus = (): HTMLElement | null => (state.popover ? pop.querySelector('button') : searchField())

function eraseSearch(): void {
  store.set({ search: '' })
  focus(searchField())
}

/** Goes to the search of the issues, and opens their section for it. */
function goToSearch(): void {
  closePopover(false)
  if (!state.saved.openSections.includes('all')) {
    toggleSection('all')
  }
  const field = searchField()
  field?.focus()
  field?.select()
}

type Sliding<Key extends string> = {
  key: Key
  /** The rows under the title, while they show. */
  selector: string
  close: boolean
  closing: Set<Key>
  /** Keeps the new state and redraws. */
  update: () => void
  /** A section's title stays in view, so closing it starts from the rows that show under it. */
  sticky?: boolean
}
const slides = new Map<string, Animation>()
/** Opens or closes what is under a title: it slides and fades, from where a press still under way has it. */
function slide<Key extends string>({ key, selector, close, closing, update, sticky = false }: Sliding<Key>): void {
  const before = find(selector)
  const from = before ? { height: before.getBoundingClientRect().height, opacity: Number(getComputedStyle(before).opacity) } : { height: 0, opacity: 0 }
  const scrolled = body.scrollTop
  const list = body.getBoundingClientRect()
  const passed = close && sticky && before && body.contains(before) ? Math.max(0, list.top + titleHeight() - before.getBoundingClientRect().top) : 0
  if (close && animates()) {
    closing.add(key)
  } else {
    closing.delete(key)
  }
  update()
  slides.get(selector)?.cancel()
  slides.delete(selector)
  const rows = find(selector)
  if (!rows || !animates()) {
    if (passed) {
      body.scrollTop = scrolled - passed
    }
    return
  }
  // Only the part in view moves: over the whole of a long group, most of the time would pass out of sight.
  // A section can scroll up as it opens, so it has the whole height of the list.
  const { top, height } = rows.getBoundingClientRect()
  const room = !body.contains(rows) ? innerHeight : sticky && !close ? list.height : Math.max(0, list.bottom - top - passed)
  const look = (tall: number, opacity: number) => ({ height: `${Math.min(tall, room)}px`, opacity })
  const motion = rows.animate([look(from.height - passed, from.opacity), close ? look(0, 0) : look(height, 1)], { duration: close ? 260 : 320, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' })
  if (passed) {
    // The rows scrolled past move inside the closing part, so the ones in view stay where they are.
    rows.scrollTop = passed
    body.scrollTop = scrolled - passed
  }
  slides.set(selector, motion)
  motion.onfinish = () => {
    slides.delete(selector)
    if (close) {
      closing.delete(key)
      draw()
    }
    motion.cancel()
    placeScrollbar()
  }
}

function toggleGroup(key: string): void {
  const { collapsed } = state.saved
  const close = !collapsed.includes(key)
  slide({ key, selector: `[data-key="${CSS.escape(`rows-${key}`)}"]`, close, closing: state.closingGroups, update: () => store.update({ collapsed: close ? [...collapsed, key] : collapsed.filter((k) => k !== key) }) })
}

function toggleSection(key: Section): void {
  const { openSections } = state.saved
  const close = openSections.includes(key)
  const section = `[data-key="section-${key}"]`
  slide({ key, selector: `${section} > .section-content`, close, closing: state.closingSections, sticky: true, update: () => store.update({ openSections: close ? openSections.filter((k) => k !== key) : [...openSections, key] }) })
  if (!close) {
    follow(section)
    if (key === 'workflows') {
      void workflows.load()
    }
  }
}

const actions: Record<string, (value: string, button: HTMLElement) => void> = {
  popover: (v) => (state.popover === v ? closePopover() : openPopover(v as Exclude<Popover, null>)),
  close: () => closePopover(),
  theme: () => store.toggleTheme(),
  section: (v) => toggleSection(v as Section),
  project: (v) => {
    store.pickProject(v)
    focus(find('[data-action="popover"][data-value="project"]'))
  },
  insert: insertVariable,
  filter: (v, button) => {
    store.toggleFilter(button.dataset.filter as FilterKey, v)
    // The last filter in use takes its row of buttons with it, and a value past the shown ones goes once unpicked.
    focusIfLost(filterFocus())
  },
  'clear-filters': () => {
    store.setFilters(noFilters())
    focus(filterFocus())
  },
  'all-options': (v) => store.showAllOptions(v as FilterKey),
  clear: () => {
    store.clearSearchAndFilters()
    focus(searchField())
  },
  erase: eraseSearch,
  field: store.toggleField,
  'edit-tone': (v) => {
    store.set({ toneOf: state.toneOf === v ? null : v })
    pop.querySelector('.palette')?.scrollIntoView({ block: 'nearest' })
  },
  tone: (v) => {
    const field = state.toneOf as string
    store.setTone(field, v as FieldTone)
    focus(find(`[data-action="edit-tone"][data-value="${CSS.escape(field)}"]`))
  },
  collapse: toggleGroup,
  details: (v) => toggleDetails(Number(v)),
  more: () => store.set({ limit: state.limit + ISSUES_PER_PAGE }),
  retry: () => void store.retry(),
  start: (v) => {
    const issue = issueOf(v)
    if (issue) {
      void store.start(issue).then(() => {
        const row = find(`[data-n="${v}"]`)
        // A Start takes a while: the list stays where the person has scrolled to since.
        if (row && inView(row)) {
          follow(`[data-n="${v}"]`)
        }
      })
    }
  },
  'open-session': (v, button) => {
    const session = state.list?.kind === 'ready' ? state.list.sessions[Number(v)] : undefined
    if (session) {
      void store.openSession(session.worktreeId, button.dataset.part ?? '')
    }
  },
  'show-session': (v, button) => void store.openSession(v, button.dataset.part ?? ''),
  favourite: (v) => {
    store.toggleFavourite(v)
    announce(state.saved.favourites.includes(v) ? 'Added to favourites.' : 'Removed from favourites.')
    // Its row in the favourites is gone once it is removed there.
    focusIfLost(find('[data-key="section-favourites"] .star') ?? find('[data-key="section-favourites"] .section-title'))
  },
  'start-session': () => void startSession(),
  'new-list': (v) => {
    if (newSession.state.list === v) {
      closeList()
    } else {
      newSession.set({ list: v as NewSessionKey })
      focusList()
    }
  },
  // Unlike closing, which keeps what was typed for the next time.
  'new-cancel': () => {
    newSession.set({ prompt: '', branch: '' })
    closePopover()
  },
  'new-surface': (v) => newSession.set({ surface: v as Surface }),
  'new-pick': (v) => {
    closeList(() => newSession.pick(v))
    if (v === NEW_BRANCH) {
      focus(pop.querySelector<HTMLElement>('.new-branch'))
    }
  },
  rename: (v) => {
    store.startRename(v)
    const field = find('[data-input="rename"]') as HTMLInputElement | null
    focus(field)
    field?.select()
  },
  'open-url': openUrl,
  'star-add': () => void addStar(),
  'feedback-load': () => void loadFeedback(),
  'feedback-send': (v) => void sendFeedback(v as FeedbackType),
  'feedback-cancel': (v) => {
    feedback.discard(v as FeedbackType)
    closePopover()
  },

  'wf-open': (v) => {
    workflows.toggleOpen(v)
    follow(`[data-key="workflow-${CSS.escape(v)}"]`)
  },
  'wf-start': (v) => void workflows.start(v),
  'wf-stop': (v) => void workflows.stop(v),
  'wf-show': (v) => void workflows.show(v),
  'wf-retry': () => {
    workflows.set({ error: null })
    void workflows.load()
  },
  'wf-projects': () => {
    if (state.workflows.choosingProject) {
      closeList()
    } else {
      workflows.set({ choosingProject: true })
      focusList()
    }
  },
  'wf-project': (v) => closeList(() => workflows.editDraft({ projectId: v })),
  'wf-cancel': () => {
    const opener = formOpener()
    workflows.close()
    focus(find(opener))
  },
  'wf-save': () => void saveWorkflows(workflows.save, 'Saved.'),
  'wf-delete': () => void saveWorkflows(workflows.remove, 'Command deleted.'),
  'wf-color': (v) => workflows.editDraft({ color: v as Tone }),
  'wf-step': () => {
    const steps = [...(state.workflows.draft?.steps ?? []), '']
    workflows.editDraft({ steps })
    focus(find(`[data-step="${steps.length - 1}"]`))
  },
  'wf-remove-step': (v) => {
    const steps = (state.workflows.draft?.steps ?? []).filter((_, i) => i !== Number(v))
    workflows.editDraft({ steps })
    focus(find(`[data-step="${Math.min(Number(v), steps.length - 1)}"]`))
  },
  'wf-layout': (v) => workflows.editDraft(v === 'new-tab' ? { newTab: true } : { newTab: false, layout: v === 'stacked' ? 'stacked' : 'side-by-side' })
}

document.addEventListener('pointerdown', (event) => {
  if (state.popover && !(event.target as Element).closest('.pop, [data-action="popover"]')) {
    closePopover(false)
  } else if (listOpen() && !(event.target as Element).closest('.list-pop, .new-choice')) {
    hideList()
  }
})

document.addEventListener('contextmenu', (event) => {
  const target = event.target as Element
  const row = target.closest<HTMLElement>('[data-menu]')
  // A field keeps its own menu, with copy and paste.
  if (!row || target.matches('input')) {
    return
  }
  event.preventDefault()
  menuAt = { x: event.clientX, y: event.clientY }
  openPopover(`session:${row.dataset.menu}`)
})

// Leaving the field saves the name, but not leaving Orca for another app, which keeps the field focused.
document.addEventListener('focusout', ({ target }) => {
  const { renaming } = state
  if (renaming && (target as Element).matches('[data-input="rename"]')) {
    setTimeout(() => {
      if (state.renaming === renaming && document.activeElement !== target) {
        endRename(true, false)
      }
    })
  }
})

document.addEventListener('click', (event) => {
  const target = event.target as Element
  const button = target.closest<HTMLButtonElement>('button[data-action]')
  if (button) {
    // A press that is still being carried out is not taken twice.
    if (!button.disabled && button.getAttribute('aria-busy') !== 'true') {
      actions[button.dataset.action as string]?.(button.dataset.value ?? '', button)
    }
    return
  }
  const row = target.closest('.issue-row')?.closest<HTMLElement>('.issue')
  // The rest of the row opens the details too, unless the press ended a text selection.
  if (row && !getSelection()?.toString()) {
    toggleDetails(Number(row.dataset.n))
  }
})

document.addEventListener('input', (event) => {
  const field = event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  const { value } = field
  if (field.dataset.feedback && isFeedback(state.popover)) {
    feedback.edit(state.popover, field.dataset.feedback, value)
    return
  }
  switch (field.dataset.input ?? field.dataset.field) {
    case 'search':
      store.set({ search: value })
      break
    case 'rename':
      if (state.renaming) {
        store.set({ renaming: { ...state.renaming, name: value } })
      }
      break
    case 'new-branch':
      newSession.set({ branch: value })
      break
    case 'new-prompt':
      newSession.set({ prompt: value })
      break
    case 'prompt':
      store.editTemplate(value)
      break
    case 'steps':
      workflows.editDraft({ steps: (state.workflows.draft?.steps ?? []).map((step, i) => (i === Number(field.dataset.step) ? value : step)) })
      break
    case 'name':
    case 'url':
      workflows.editDraft({ [field.dataset.field as string]: value })
  }
})

document.addEventListener('change', (event) => {
  const { value, dataset } = event.target as HTMLSelectElement
  if (dataset.select === 'group') {
    store.update({ group: value as GroupKey })
  } else if (dataset.select === 'sort') {
    store.update({ sort: value as SortKey })
  }
})

// ---- keys ----

/** The place an arrow, Home or End key moves to among `count` controls laid out in `columns`, or null for another key. */
function moveTo(key: string, from: number, count: number, columns: number): number | null {
  const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: count - 1, ArrowUp: from - columns, ArrowDown: from + columns }[key]
  return to === undefined ? null : (to + count) % count
}

/** What Escape closes, the innermost first; false when there is nothing to close. */
function escape(target: Element): boolean {
  const typing = target.matches('input, textarea, select')
  if (listOpen()) {
    closeList()
    return true
  }
  if (state.popover) {
    closePopover()
    return true
  }
  if (state.renaming) {
    endRename(false)
    return true
  }
  if (typing) {
    const searching = target.matches('[type=search]') && Boolean((target as HTMLInputElement).value)
    if (searching) {
      eraseSearch()
    }
    return searching
  }
  // The focused row, else the last open one in view.
  const visible = [...document.querySelectorAll('.issue.expanded, .wf-item.expanded')].filter(inView)
  const row = target.closest('.issue.expanded, .wf-item.expanded') ?? visible.at(-1)
  const title = row?.querySelector<HTMLElement>('.issue-title, .wf-main')
  title?.click()
  if (!row?.contains(document.activeElement) || document.activeElement?.closest('.unfold')) {
    focus(title)
  }
  return Boolean(title)
}

document.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement
  const { key } = event
  if (event.isComposing) {
    return
  }
  if (key === 'Enter' && target.matches('[data-input="rename"]')) {
    event.preventDefault()
    endRename(true)
    return
  }
  if (key === 'Enter' && (event.metaKey || event.ctrlKey || target.matches('.new-branch')) && target.closest('.new-session-pop')) {
    event.preventDefault()
    void startSession()
    return
  }
  // From a field only with a modifier: the issue is public, and Enter alone is easily pressed. Once per press, as an
  // answer can come while the key is still down.
  const sends = target.matches('[data-action="feedback-send"]') || ((event.metaKey || event.ctrlKey) && target.closest('.feedback-form'))
  if (key === 'Enter' && sends && isFeedback(state.popover)) {
    event.preventDefault()
    if (!event.repeat) {
      void sendFeedback(state.popover)
    }
    return
  }
  const inForm = Boolean(target.closest('.wf-editor'))
  if (key === 'Enter' && inForm && (event.metaKey || event.ctrlKey || target.matches('input'))) {
    event.preventDefault()
    actions['wf-save']!('', target)
    return
  }
  const arrow = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : null
  const row = target.closest<HTMLElement>('.sortable')
  if (arrow && row && event.altKey && !event.metaKey && !event.ctrlKey && !target.matches('input')) {
    event.preventDefault()
    stepRow(row, arrow)
    return
  }
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return
  }
  const palette = target.closest('.wf-palette')
  if (palette && target.matches('button')) {
    const buttons = [...palette.querySelectorAll<HTMLElement>('button')]
    const to = moveTo(key, buttons.indexOf(target), buttons.length, getComputedStyle(palette).gridTemplateColumns.split(' ').length)
    if (to !== null) {
      event.preventDefault()
      focus(buttons[to])
      return
    }
  }
  const list = target.closest('.list-pop')
  if (list && /^(ArrowUp|ArrowDown|Home|End)$/.test(key)) {
    event.preventDefault()
    const buttons = [...list.querySelectorAll<HTMLElement>('button')]
    const next = buttons[moveTo(key, buttons.indexOf(target), buttons.length, 1) ?? 0]
    focus(next)
    next?.scrollIntoView({ block: 'nearest' })
    return
  }
  if (key === 'Escape') {
    if (escape(target)) {
      event.preventDefault()
    }
  } else if (key === '/' && !target.matches('input, textarea, select')) {
    event.preventDefault()
    goToSearch()
  } else if (key === 'Tab' && target.closest('.pop')) {
    const controls = [...pop.querySelectorAll<HTMLElement>('button:not(:disabled, [tabindex="-1"]), input, textarea, select')]
    const [edge, other] = event.shiftKey ? [controls[0], controls.at(-1)] : [controls.at(-1), controls[0]]
    // The colours are one stop, whichever of them the arrow keys reached.
    if (target === edge || (!event.shiftKey && target.closest('.wf-palette')?.contains(edge ?? null))) {
      event.preventDefault()
      other?.focus()
    }
  }
})

// ---- dragging favourites and commands into order ----

let dragged: HTMLElement | null = null
const sortable = (event: Event): HTMLElement | null => (event.target instanceof Element ? event.target.closest<HTMLElement>('.sortable') : null)
/** The row under the pointer, when the dragged one can take its place: a favourite never lands among the commands. */
const dropRow = (event: DragEvent): HTMLElement | null => {
  const over = sortable(event)
  return dragged && over?.parentElement === dragged.parentElement ? over : null
}
const clearDrops = (): void => document.querySelectorAll('.sortable').forEach((row) => row.classList.remove('drop-above', 'drop-below'))

document.addEventListener('dragstart', (event) => {
  // Selected text in a row drags too, and moves nothing.
  dragged = event.target instanceof Element && event.target.matches('[draggable=true]') ? sortable(event) : null
  if (dragged && event.dataTransfer) {
    // Not as text, so nothing outside the panel can take it for something typed.
    event.dataTransfer.setData('application/x-task-radar-row', dragged.dataset.item ?? '')
    event.dataTransfer.effectAllowed = 'move'
    dragged.classList.add('dragging')
  }
})
document.addEventListener('dragover', (event) => {
  const over = dropRow(event)
  clearDrops()
  if (dragged && over) {
    event.preventDefault()
    // A redraw meanwhile takes the class off.
    dragged.classList.add('dragging')
    if (over !== dragged) {
      over.classList.add(dragged.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING ? 'drop-below' : 'drop-above')
    }
  }
})
document.addEventListener('drop', (event) => {
  event.preventDefault()
  const over = dropRow(event)
  if (dragged && over && over !== dragged) {
    moveRow(dragged, over)
  }
})
document.addEventListener('dragend', () => {
  clearDrops()
  dragged?.classList.remove('dragging')
  dragged = null
})

for (const area of [body, foot]) {
  area.addEventListener('scroll', () => {
    place()
    placeScrollbar()
  }, { passive: true, capture: true })
}
// A row that opens or closes changes the list's height over a moment.
body.addEventListener('transitionend', placeScrollbar)
new ResizeObserver(placeScrollbar).observe(body)
scrollbar.addEventListener('pointerdown', (event) => {
  event.preventDefault()
  const [from, start] = [event.clientY, body.scrollTop]
  const perPixel = (body.scrollHeight - body.clientHeight) / (body.clientHeight - thumbHeight())
  scrollbar.setPointerCapture(event.pointerId)
  scrollbar.classList.add('dragged')
  scrollbar.onpointermove = (move) => void (body.scrollTop = start + (move.clientY - from) * perPixel)
  scrollbar.onlostpointercapture = () => {
    scrollbar.onpointermove = null
    scrollbar.classList.remove('dragged')
  }
})
addEventListener('resize', place)
const readOrcaTheme = (): void => store.set({ orcaTheme: document.documentElement.classList.contains('dark') ? 'dark' : 'light' })
readOrcaTheme()
orca.on('theme', readOrcaTheme)
const stop = store.run()
// Orca closes the page when another tab shows: a template edit still waiting is saved on the way out.
addEventListener('pagehide', stop)
