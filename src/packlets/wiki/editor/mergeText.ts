import { diff3Merge } from 'node-diff3'

// Browsers use LF in a text field, but most pages are stored with CRLF.
export const toLf = (text: string) => text.replace(/\r\n/g, '\n')

export const sameText = (a: string, b: string) => toLf(a) === toLf(b)

/** Uses the line endings of the page, so that a save changes no other lines. */
export const withLineEndingsOf = (page: string, text: string) =>
  page.includes('\r\n') ? toLf(text).replaceAll('\n', '\r\n') : toLf(text)

/**
 * Puts the changes of two people together, line by line. Both started from
 * `base`. Returns nothing when they changed the same place in different ways.
 */
export function mergeText(base: string, mine: string, theirs: string) {
  const [a, o, b] = [mine, base, theirs].map(text => toLf(text).split('\n'))
  const parts = diff3Merge(a, o, b, { excludeFalseConflicts: true })
  if (parts.some(part => part.conflict)) return undefined
  return parts.flatMap(part => part.ok ?? []).join('\n')
}
