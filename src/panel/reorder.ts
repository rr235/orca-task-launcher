// Moving a row to another place in its list, for the favourites, the sessions and the commands.

/** The list with the item at `from` moved to `to`, or null when that moves nothing. */
export function moved<T>(list: T[], from: number, to: number): T[] | null {
  if (from < 0 || to < 0 || to >= list.length || to === from) {
    return null
  }
  const next = [...list]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
