import { CopyButton } from './CopyButton'
import type { OfferedDraft } from './editorDraft'

export interface DraftBannerProps {
  draft: OfferedDraft
  onRestore: () => void
  onDiscard: () => void
}

const messages: Record<OfferedDraft['status'], string> = {
  restore: '.',
  merge:
    ', and someone has saved this page since then. Restore adds your changes to the new version.',
  outdated:
    ', but someone has changed the same part of this page since then. Copy your draft and merge it by hand.',
}

/** Offers a draft from an earlier visit. */
export function DraftBanner({ draft, onRestore, onDiscard }: DraftBannerProps) {
  return (
    <div
      data-wiki-draft
      className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-sm"
    >
      <span className="mr-auto">
        You have unsaved changes from {new Date(draft.savedAt).toLocaleString()}
        {messages[draft.status]}
      </span>
      <div className="flex gap-2">
        {draft.status === 'outdated' ? (
          <CopyButton label="Copy draft" getText={() => draft.content} />
        ) : (
          <button
            type="button"
            className="rounded-md bg-[#1c1916] px-3 py-1 text-white"
            onClick={onRestore}
          >
            Restore
          </button>
        )}
        <button
          type="button"
          className="rounded-md border border-neutral-400 px-3 py-1"
          onClick={onDiscard}
        >
          Discard
        </button>
      </div>
    </div>
  )
}
