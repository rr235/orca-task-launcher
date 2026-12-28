// Changes an element's children to match new HTML, keeping every element that is still there. Focus, a
// half-typed field, an open details section and its animation all live on the element, so they survive
// a redraw. `data-key` names an element that can move or come and go among its siblings.

const keyOf = (node: Node): string | null => (node instanceof Element ? (node.getAttribute('data-key') ?? (node.id || null)) : null)

function sameKind(a: Node, b: Node): boolean {
  return a.nodeName === b.nodeName && (!(a instanceof Element) || a.classList[0] === (b as Element).classList[0])
}

/** Moves a child; where the browser can, it keeps its focus, scroll position and animations. */
function move(parent: Element, child: Node, before: Node | null): void {
  if ('moveBefore' in Element.prototype) {
    parent.moveBefore(child, before)
  } else {
    parent.insertBefore(child, before)
  }
}

// The page sizes these itself: a textarea dragged taller, and the popover where `place` hangs it.
const STYLED_BY_PAGE = 'textarea, .pop'

function syncAttributes(from: Element, to: Element): void {
  for (const { name, value } of [...to.attributes]) {
    if (from.getAttribute(name) !== value) {
      from.setAttribute(name, value)
    }
  }
  for (const { name } of [...from.attributes]) {
    if (!to.hasAttribute(name) && !(name === 'style' && from.matches(STYLED_BY_PAGE))) {
      from.removeAttribute(name)
    }
  }
}

function syncNode(from: Node, to: Node): void {
  if (!(from instanceof Element)) {
    if (from.nodeValue !== to.nodeValue) {
      from.nodeValue = to.nodeValue
    }
    return
  }
  syncAttributes(from, to as Element)
  if (from instanceof HTMLTextAreaElement) {
    const { value } = to as HTMLTextAreaElement
    // Setting even the same value would move the caret.
    if (from.value !== value) {
      from.value = value
    }
    return
  }
  syncChildren(from, to as Element)
  if (from instanceof HTMLInputElement) {
    const next = to as HTMLInputElement
    from.checked = next.checked
    if (from.type !== 'checkbox' && from.value !== next.value) {
      from.value = next.value
    }
  } else if (from instanceof HTMLSelectElement && from.value !== (to as HTMLSelectElement).value) {
    from.value = (to as HTMLSelectElement).value
  }
}

function syncChildren(from: Element, to: ParentNode): void {
  const keyed = new Map<string, ChildNode>()
  const nextKeys = new Set([...to.childNodes].map(keyOf))
  for (const child of [...from.childNodes]) {
    const key = keyOf(child)
    if (key && nextKeys.has(key)) {
      keyed.set(key, child)
    } else if (key) {
      // Gone first, so nothing after it has to move past it.
      child.remove()
    }
  }
  const kept = new Set<Node>()
  let cursor: ChildNode | null = from.firstChild
  for (const next of [...to.childNodes]) {
    // An element another one was matched to, or that has its own key, is no match for an unkeyed one.
    while (cursor && kept.has(cursor)) {
      cursor = cursor.nextSibling
    }
    const key = keyOf(next)
    const candidate: ChildNode | null = key ? (keyed.get(key) ?? null) : cursor && !keyOf(cursor) ? cursor : null
    if (candidate && sameKind(candidate, next)) {
      if (candidate === cursor) {
        cursor = cursor.nextSibling
      } else {
        move(from, candidate, cursor)
      }
      kept.add(candidate)
      syncNode(candidate, next)
    } else {
      kept.add(from.insertBefore(next, cursor))
    }
  }
  for (const child of [...from.childNodes]) {
    if (!kept.has(child)) {
      child.remove()
    }
  }
}

export function morph(element: Element, html: string): void {
  const template = document.createElement('template')
  template.innerHTML = html
  syncChildren(element, template.content)
}
