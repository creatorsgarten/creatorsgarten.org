export interface EditorDraft {
  content: string
  revision: string | undefined
  savedAt: number
  submitted?: boolean
}

const keyFor = (pageRef: string) => `wiki-draft:${pageRef}`

// Browsers send textarea values with CRLF line endings on form submit.
const normalize = (text: string) => text.replace(/\r\n/g, '\n')

export function readDraft(pageRef: string): EditorDraft | undefined {
  try {
    const raw = localStorage.getItem(keyFor(pageRef))
    if (!raw) return undefined
    const draft = JSON.parse(raw)
    if (typeof draft?.content !== 'string') return undefined
    return draft
  } catch {
    return undefined
  }
}

export function writeDraft(pageRef: string, draft: EditorDraft) {
  try {
    localStorage.setItem(keyFor(pageRef), JSON.stringify(draft))
  } catch {
    // Storage may be full or disabled (e.g. private mode). Drafts are best effort.
  }
}

export function clearDraft(pageRef: string) {
  try {
    localStorage.removeItem(keyFor(pageRef))
  } catch {
    // ignore
  }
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
  draft: EditorDraft | undefined,
  current: { content: string; revision: string | undefined }
): 'drop' | 'restore' | 'outdated' {
  if (!draft) return 'drop'
  if (sameContent(draft.content, current.content)) return 'drop'
  if (draft.revision === current.revision) return 'restore'
  // The form was submitted and the revision moved on: the save went through.
  if (draft.submitted) return 'drop'
  return 'outdated'
}
