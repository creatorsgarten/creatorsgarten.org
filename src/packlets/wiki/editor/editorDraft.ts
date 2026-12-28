export interface EditorDraft {
  /** Each visit to the editor has its own draft, so none replaces another. */
  id: string
  content: string
  /** The revision of the page that the draft is based on. */
  revision?: string | undefined
  savedAt: number
}

export interface OfferedDraft extends EditorDraft {
  status: 'restore' | 'outdated'
}

/** The page as the editor loaded it. */
export interface CurrentPage {
  content: string
  revision?: string | undefined
  /** The draft that was in the form when this person last saved the page. */
  savedDraftId?: string | undefined
}

const keyFor = (pageRef: string) => `wiki-draft:${pageRef}`

// Browsers send textarea values with CRLF line endings on form submit.
const normalize = (text: string) => text.replace(/\r\n/g, '\n')

const isDraft = (draft: any): draft is EditorDraft =>
  typeof draft?.id === 'string' && typeof draft.content === 'string'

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

export function sameContent(a: string, b: string) {
  return normalize(a) === normalize(b)
}

/**
 * Decides what to do with a stored draft when the editor loads.
 *
 * - `drop`: nothing worth restoring (same as the page, or it was saved).
 * - `restore`: the draft is based on the current revision and can be restored.
 * - `outdated`: someone saved the page after this draft was made, so
 *   restoring it would overwrite their changes. Offer to copy it instead.
 */
export function checkDraft(
  draft: EditorDraft,
  current: CurrentPage
): 'drop' | 'restore' | 'outdated' {
  if (draft.id === current.savedDraftId) return 'drop'
  if (sameContent(draft.content, current.content)) return 'drop'
  return draft.revision === current.revision ? 'restore' : 'outdated'
}

/** Finds the drafts to offer, newest first, and removes the ones to drop. */
export function findDrafts(
  pageRef: string,
  current: CurrentPage
): OfferedDraft[] {
  const offered: OfferedDraft[] = []
  for (const draft of readDrafts(pageRef)) {
    const status = checkDraft(draft, current)
    if (status === 'drop') removeDraft(pageRef, draft.id)
    else offered.push({ ...draft, status })
  }
  return offered.sort((a, b) => b.savedAt - a.savedAt)
}
