import { mergeText, sameText, toLf, withLineEndingsOf } from './mergeText'

/** A page as it is stored. A page that does not exist has no revision. */
export interface PageVersion {
  content: string
  revision?: string | undefined
}

export type SaveResult =
  | {
      status: 'saved'
      page: PageVersion
      /** Someone else changed the page too, and it has both changes now. */
      merged: boolean
    }
  /** Someone else changed the same place. Nothing was saved. */
  | { status: 'conflict' }
  | { status: 'failed'; message: string }

/** More than this many newer changes during one save is not normal. */
const MAX_ATTEMPTS = 5

/**
 * Saves a page. If someone else has changed it since `base`, this puts both
 * changes together and saves the result.
 */
export async function savePage(
  pageRef: string,
  base: PageVersion,
  text: string
): Promise<SaveResult> {
  const typed = text
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const content = withLineEndingsOf(base.content, text)
    const { ok, body } = await postPage({
      pageRef,
      content,
      oldRevision: base.revision,
    })
    if (ok) {
      const page = { content, revision: body.revision }
      return { status: 'saved', page, merged: text !== typed }
    }
    if (!body.latest) return { status: 'failed', message: body.error }

    const merged = mergeText(base.content, text, body.latest.content)
    if (merged === undefined) return { status: 'conflict' }
    base = body.latest
    // The page has these changes already. That happens when the answer to an
    // earlier save got lost.
    if (merged === toLf(base.content)) {
      return { status: 'saved', page: base, merged: !sameText(merged, typed) }
    }
    text = merged
  }
  return { status: 'failed', message: 'The page keeps changing' }
}

async function postPage(input: object) {
  try {
    const response = await fetch('/api/wiki/save', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
    return { ok: response.ok, body: await response.json() }
  } catch {
    const error = 'The site did not answer, so the page may or may not be saved'
    return { ok: false, body: { error } as Record<string, any> }
  }
}
