import { mergeText, sameText, toLf } from './mergeText'
import type { PageVersion } from './savePage'

export interface EditorDraft {
  /** Each visit to the editor has its own draft, so none replaces another. */
  id: string
  content: string
  /** The page that the draft is based on. */
  base: PageVersion
  savedAt: number
}

export interface OfferedDraft extends EditorDraft {
  /**
   * - `restore`: the page has not changed since the draft was made.
   * - `merge`: it has, and `restored` has both changes.
   * - `outdated`: it has changed in the same place. Offer to copy the draft,
   *   because restoring it would undo the other change.
   */
  status: 'restore' | 'merge' | 'outdated'
  /** The text to put in the editor. */
  restored: string
}

const keyFor = (pageRef: string) => `wiki-draft:${pageRef}`

const isDraft = (draft: any): draft is EditorDraft =>
  typeof draft?.id === 'string' &&
  typeof draft.content === 'string' &&
  typeof draft.base?.content === 'string'

export function readDrafts(pageRef: string): EditorDraft[] {
  try {
    const drafts = JSON.parse(localStorage.getItem(keyFor(pageRef)) ?? '[]')
    return Array.isArray(drafts) ? drafts.filter(isDraft) : []
  } catch {
    return []
  }
}

function writeDrafts(pageRef: string, drafts: EditorDraft[]) {
  try {
    if (drafts.length > 0) {
      localStorage.setItem(keyFor(pageRef), JSON.stringify(drafts))
    } else {
      localStorage.removeItem(keyFor(pageRef))
    }
  } catch {
    // Storage may be full or disabled (e.g. private mode). Drafts are best effort.
  }
}

/** Saves a draft next to the other drafts of the page. */
export function writeDraft(pageRef: string, draft: EditorDraft) {
  const others = readDrafts(pageRef).filter(({ id }) => id !== draft.id)
  writeDrafts(pageRef, [...others, draft])
}

export function removeDraft(pageRef: string, id: string) {
  writeDrafts(
    pageRef,
    readDrafts(pageRef).filter(draft => draft.id !== id)
  )
}

/**
 * Decides what to do with a stored draft when the editor loads. Returns nothing
 * when the page has everything that is in the draft.
 */
export function checkDraft(
  draft: EditorDraft,
  page: PageVersion
): OfferedDraft | undefined {
  if (sameText(draft.content, page.content)) return undefined
  if (draft.base.revision === page.revision) {
    return { ...draft, status: 'restore', restored: draft.content }
  }
  const merged = mergeText(draft.base.content, draft.content, page.content)
  if (merged === undefined) {
    return { ...draft, status: 'outdated', restored: draft.content }
  }
  if (merged === toLf(page.content)) return undefined
  return { ...draft, status: 'merge', restored: merged }
}

/** Finds the drafts to offer, newest first, and removes the others. */
export function findDrafts(pageRef: string, page: PageVersion): OfferedDraft[] {
  const offered: OfferedDraft[] = []
  for (const draft of readDrafts(pageRef)) {
    const offer = checkDraft(draft, page)
    if (offer) offered.push(offer)
    else removeDraft(pageRef, draft.id)
  }
  return offered.sort((a, b) => b.savedAt - a.savedAt)
}
