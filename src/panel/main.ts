// Puts the panel on the page: draws the state, and turns presses, typing, keys and drags into store calls.
import { noFilters, type FilterKey, type GroupKey, type SortKey } from './list'
import { morph } from './morph'
import { bugReportUrl, createStore, FEATURE_FORM, ISSUES_PER_PAGE, formShown, pickingColor, type FieldTone, type LocalStore, type Popover, type Section, type SessionsTab } from './store'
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
const { state, workflows } = store

// ---- drawing ----

const drawn = new Map<HTMLElement, string>()
function show(element: HTMLElement, html: string): void {
  if (drawn.get(element) !== html) {
    drawn.set(element, html)
    morph(element, html)
  }
}

/** The sections and the form each keep their own scroll position; a form always opens at its top. */
const scrolls = new Map<string, number>()
const viewKey = (): string => (formShown(state) ? 'form' : 'sections')
let shownView = ''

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
  const view = viewKey()
  if (view !== shownView) {
    scrolls.set(shownView, body.scrollTop)
  }
  const before = document.activeElement
  const row = before?.closest('.issue, .wf-item')?.getAttribute('data-key') ?? null
  show(head, headView(state))
  show(body, bodyView(state))
  show(foot, footView(state))
  show(pop, popoverView(state))
  place()
  if (view !== shownView) {
    shownView = view
    body.scrollTop = view === 'form' ? 0 : (scrolls.get(view) ?? 0)
  }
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

/** Hangs the popover under the control that opened it, inside the panel. */
function place(): void {
  const popover = pop.querySelector<HTMLElement>('.pop')
  const anchor = find('[data-action="popover"][aria-expanded="true"]')
  if (popover && anchor) {
    const least = head.offsetHeight + 8
    const button = anchor.getBoundingClientRect()
    popover.style.maxHeight = ''
    const [above, below] = [button.top - 7 - least, innerHeight - 10 - (button.bottom + 7)]
    // Above its button only when it does not fit below and has more room there.
    const up = popover.offsetHeight > below && above > below
    const lowest = innerHeight - 265
    const top = Math.max(least, Math.min(up ? button.top - 7 - popover.offsetHeight : button.bottom + 7, lowest))
    popover.style.top = `${top}px`
    popover.style.maxHeight = `${(up && top < lowest ? button.top - 7 : innerHeight - 10) - top}px`
  }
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

function closePopover(refocusTrigger = true): void {
  const { popover } = state
  if (popover) {
    store.set({ popover: null, toneOf: null })
    if (refocusTrigger) {
      focus(find(`[data-action="popover"][data-value="${CSS.escape(popover)}"]`))
    }
  }
}

function openPopover(name: Exclude<Popover, null>): void {
  store.set({ popover: name, toneOf: null })
  const text = pop.querySelector('textarea')
  focus(text ?? pop.querySelector<HTMLElement>('.wf-palette [tabindex="0"], .pick-project[aria-pressed="true"]') ?? pop.querySelector('button'))
  text?.setSelectionRange(text.value.length, text.value.length)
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

/** Moves a workflow and slides the rows to their new places. */
function moveWorkflow(id: string, to: number): void {
  const rows = () => [...foot.querySelectorAll<HTMLElement>('.wf-item')]
  const before = new Map(rows().map((row) => [row, row.getBoundingClientRect().top]))
  void workflows.move(id, to)
  if (animates()) {
    for (const row of rows()) {
      const shift = (before.get(row) ?? 0) - row.getBoundingClientRect().top
      if (shift) {
        row.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], { duration: 190, easing: 'cubic-bezier(.16,1,.3,1)' })
      }
    }
  }
  const name = state.workflows.list?.[to]?.name
  if (name) {
    announce(`${name} moved to position ${to + 1}.`)
  }
}

function stepWorkflow(id: string, by: -1 | 1): void {
  const from = state.workflows.list?.findIndex((w) => w.id === id) ?? -1
  moveWorkflow(id, from + by)
  focus(find(`.wf-handle[data-value="${CSS.escape(id)}"]`))
}

/** Slides in the form, or the list on the way back, and puts focus where typing goes on. */
function changeMode(change: () => void, focusOn: string): void {
  change()
  if (animates()) {
    const from = state.workflows.mode === 'edit' ? 8 : -8
    find('.workflows')?.animate([{ opacity: 0.55, transform: `translateX(${from}px)` }, { opacity: 1, transform: 'none' }], { duration: 170, easing: 'cubic-bezier(.16,1,.3,1)' })
  }
  const target = find(focusOn)
  focus(target)
  target?.scrollIntoView({ block: 'nearest' })
}

/** The button the open form was opened with. */
const formOpener = (): string => {
  const id = state.workflows.draft?.id
  return id ? `[data-action="wf-edit"][data-value="${CSS.escape(id)}"]` : '[data-action="wf-add"]'
}
const leaveForm = (): void => changeMode(workflows.close, formOpener())

async function saveWorkflows(request: () => Promise<void>, done: string): Promise<void> {
  const { mode } = state.workflows
  const opener = formOpener()
  await request()
  if (state.workflows.mode !== mode) {
    announce(done)
    // A deleted command's row is gone.
    focusIfLost(find(opener) ?? find('[data-action="wf-manage"]'))
  }
}

const searchField = (): HTMLInputElement | null => document.querySelector('[data-input="search"]')

function eraseSearch(): void {
  store.set({ search: '' })
  focus(searchField())
}

/** Goes to the search of the issues, and opens their section for it. */
function goToSearch(): void {
  closePopover(false)
  if (!formShown(state)) {
    if (!state.saved.openSections.includes('all')) {
      toggleSection('all')
    }
    const field = searchField()
    field?.focus()
    field?.select()
  }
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
  tab: (v) => {
    store.update({ sessionsTab: v as SessionsTab })
    if (!state.saved.openSections.includes('sessions')) {
      toggleSection('sessions')
    }
  },
  project: (v) => {
    store.pickProject(v)
    focus(find('[data-action="popover"][data-value="project"]'))
  },
  insert: insertVariable,
  filter: (v, button) => {
    store.toggleFilter(button.dataset.filter as FilterKey, v)
    // The last filter in use takes its row of buttons with it.
    focusIfLost(searchField())
  },
  'clear-filters': () => {
    store.setFilters(noFilters())
    focus(state.popover ? pop.querySelector('button') : searchField())
  },
  'all-options': (v) => {
    state.allOptions.add(v as FilterKey)
    draw()
  },
  clear: () => {
    state.search = ''
    store.setFilters(noFilters())
    focus(searchField())
  },
  erase: eraseSearch,
  field: (v) => {
    const { fields } = state.saved
    state.toneOf = null
    store.update({ fields: fields.includes(v) ? fields.filter((f) => f !== v) : [...fields, v] })
  },
  'edit-tone': (v) => {
    store.set({ toneOf: state.toneOf === v ? null : v })
    pop.querySelector('.palette')?.scrollIntoView({ block: 'nearest' })
  },
  tone: (v) => {
    const field = state.toneOf as string
    state.toneOf = null
    store.update({ tones: { ...state.saved.tones, [field]: v as FieldTone } })
    focus(find(`[data-action="edit-tone"][data-value="${CSS.escape(field)}"]`))
  },
  collapse: toggleGroup,
  details: (v) => toggleDetails(Number(v)),
  more: () => store.set({ limit: state.limit + ISSUES_PER_PAGE }),
  retry: () => {
    state.error = null
    void store.load()
  },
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
  'open-url': openUrl,
  feature: () => openUrl(FEATURE_FORM),
  bug: () => openUrl(bugReportUrl(state.version)),

  'wf-open': (v) => {
    const { open } = state.workflows
    if (!open.delete(v)) {
      open.add(v)
    }
    draw()
    follow(`[data-key="workflow-${CSS.escape(v)}"]`)
  },
  'wf-start': (v) => void workflows.start(v),
  'wf-stop': (v) => void workflows.stop(v),
  'wf-show': (v) => void workflows.show(v),
  'wf-retry': () => {
    workflows.set({ error: null })
    void workflows.load()
  },
  'wf-manage': () => changeMode(() => workflows.set({ mode: state.workflows.mode === 'manage' ? 'list' : 'manage' }), '[data-action="wf-manage"]'),
  'wf-add': () => changeMode(() => workflows.edit(null, state.project?.id), '[data-field="name"]'),
  'wf-edit': (v) => changeMode(() => workflows.edit(v), '[data-field="name"]'),
  'wf-cancel': leaveForm,
  'wf-save': () => void saveWorkflows(workflows.save, 'Saved.'),
  'wf-delete': () => void saveWorkflows(workflows.remove, 'Command deleted.'),
  'wf-color': (v) => workflows.editDraft({ color: v as Tone }),
  'wf-pick-color': (v) => {
    const id = pickingColor(state.popover)
    closePopover()
    if (id !== null) {
      void workflows.setColor(id, v as Tone)
    }
  },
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
  'wf-layout': (v) => workflows.editDraft({ layout: v === 'stacked' ? 'stacked' : 'side-by-side' })
}

document.addEventListener('pointerdown', (event) => {
  if (state.popover && !(event.target as Element).closest('.pop, [data-action="popover"]')) {
    closePopover(false)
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
  switch (field.dataset.input ?? field.dataset.field) {
    case 'search':
      store.set({ search: value })
      break
    case 'prompt':
      store.editTemplate(value)
      break
    case 'steps':
      workflows.editDraft({ steps: (state.workflows.draft?.steps ?? []).map((step, i) => (i === Number(field.dataset.step) ? value : step)) })
      break
    case 'newTab':
      workflows.editDraft({ newTab: (field as HTMLInputElement).checked })
      break
    case 'name':
    case 'url':
    case 'projectId':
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
  if (state.popover) {
    closePopover()
    return true
  }
  if (formShown(state)) {
    leaveForm()
    return true
  }
  if (typing) {
    const searching = target.matches('[type=search]') && Boolean((target as HTMLInputElement).value)
    if (searching) {
      eraseSearch()
    }
    return searching
  }
  if (state.workflows.mode === 'manage' && state.saved.openSections.includes('workflows')) {
    actions['wf-manage']!('', body)
    return true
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
  const inForm = Boolean(target.closest('.wf-editor'))
  if (key === 'Enter' && inForm && (event.metaKey || event.ctrlKey || target.matches('input:not([type=checkbox])'))) {
    event.preventDefault()
    actions['wf-save']!('', target)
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
  if (target.matches('.tab') && /^(ArrowLeft|ArrowRight|Home|End)$/.test(key)) {
    event.preventDefault()
    const tabs = [...document.querySelectorAll<HTMLElement>('.tab')]
    const tab = tabs[moveTo(key, tabs.indexOf(target), tabs.length, 1) ?? 0]
    tab?.click()
    focus(tab)
  } else if (target.matches('.wf-handle') && (key === 'ArrowUp' || key === 'ArrowDown')) {
    event.preventDefault()
    stepWorkflow(target.dataset.value ?? '', key === 'ArrowUp' ? -1 : 1)
  } else if (key === 'Escape') {
    if (escape(target)) {
      event.preventDefault()
    }
  } else if (key === '/' && !target.matches('input, textarea, select')) {
    event.preventDefault()
    goToSearch()
  } else if (key === 'Tab' && target.closest('.pop')) {
    const controls = [...pop.querySelectorAll<HTMLElement>('button:not(:disabled, [tabindex="-1"]), textarea, select')]
    const [edge, other] = event.shiftKey ? [controls[0], controls.at(-1)] : [controls.at(-1), controls[0]]
    // The colours are one stop, whichever of them the arrow keys reached.
    if (target === edge || (!event.shiftKey && target.closest('.wf-palette')?.contains(edge ?? null))) {
      event.preventDefault()
      other?.focus()
    }
  }
})

// ---- dragging workflows into order ----

let dragged: HTMLElement | null = null
const sortable = (event: DragEvent): HTMLElement | null => (event.target as Element).closest<HTMLElement>('.sortable')
const clearDrops = (): void => foot.querySelectorAll('.sortable').forEach((row) => row.classList.remove('drop-above', 'drop-below'))

document.addEventListener('dragstart', (event) => {
  dragged = sortable(event)
  if (dragged && event.dataTransfer) {
    event.dataTransfer.setData('text/plain', dragged.dataset.item ?? '')
    event.dataTransfer.effectAllowed = 'move'
    dragged.classList.add('dragging')
  }
})
document.addEventListener('dragover', (event) => {
  const over = sortable(event)
  if (dragged && over) {
    event.preventDefault()
    clearDrops()
    if (over !== dragged) {
      over.classList.add(dragged.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING ? 'drop-below' : 'drop-above')
    }
  }
})
document.addEventListener('drop', (event) => {
  event.preventDefault()
  const over = sortable(event)
  const to = state.workflows.list?.findIndex((w) => w.id === over?.dataset.item) ?? -1
  if (dragged?.dataset.item && over !== dragged && to >= 0) {
    moveWorkflow(dragged.dataset.item, to)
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
