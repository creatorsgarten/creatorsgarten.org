import { CopyButton } from './CopyButton'

export type SaveNoticeState =
  | { status: 'merged' }
  | { status: 'conflict' }
  | { status: 'failed'; message: string }

export interface SaveNoticeProps {
  notice: SaveNoticeState
  pageRef: string
  getText: () => string | undefined
  onOpenLatest: () => void
}

/** Says how a save went, when it did not simply lead to the page. */
export function SaveNotice(props: SaveNoticeProps) {
  const { notice } = props
  if (notice.status === 'merged') {
    return (
      <div
        role="status"
        className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-green-600 bg-green-50 p-3 text-sm"
      >
        <span className="mr-auto">
          Your changes are saved. Someone else changed this page too, so it has
          both changes now.
        </span>
        <a href={`/wiki/${props.pageRef}`} className="underline">
          View the page
        </a>
      </div>
    )
  }
  return (
    <div
      role="alert"
      className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-red-600 bg-red-50 p-3 text-sm"
    >
      <span className="mr-auto">
        {notice.status === 'conflict'
          ? 'Nothing was saved, because someone else changed the same part of this page. Copy your text, then add your changes to the new version.'
          : `Unable to save: ${notice.message}. Your text is still here, so you can try again or copy it.`}
      </span>
      <div className="flex gap-2">
        <CopyButton label="Copy my text" getText={props.getText} />
        {notice.status === 'conflict' && (
          <button
            type="button"
            className="rounded-md border border-neutral-400 px-3 py-1"
            onClick={props.onOpenLatest}
          >
            Open the new version
          </button>
        )}
      </div>
    </div>
  )
}
