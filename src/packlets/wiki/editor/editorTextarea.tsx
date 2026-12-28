import { useEffect, useRef, useState } from 'react'
import { useStore } from '@nanostores/react'
import { EditorSettings } from './editorSettings'
import { EditorView } from './EditorView'
import { EditorControls } from './EditorControls'
import {
  findDrafts,
  removeDraft,
  sameContent,
  writeDraft,
  type OfferedDraft,
} from './editorDraft'

export interface EditorTextareaProps {
  editable: boolean
  defaultValue: string
  pageRef: string
  revision?: string | undefined
  /** The draft that was in the form when this person last saved the page. */
  savedDraftId?: string | undefined
}

export interface EditorInitData {
  forcePlain: boolean
  defaultValue: string
}

const DRAFT_SAVE_DELAY_MS = 1000

/**
 * Main editor component that combines controls and the editor view
 */
export function EditorTextarea(props: EditorTextareaProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState(false)
  const [initData, setInitData] = useState<EditorInitData>(() => ({
    forcePlain: true,
    defaultValue: props.defaultValue,
  }))
  // Bumped to remount the editor when content is replaced from outside
  // (restoring a draft), because the textareas are uncontrolled.
  const [editorKey, setEditorKey] = useState(0)
  /** Drafts from other visits, which wait for a decision. */
  const [offeredDrafts, setOfferedDrafts] = useState<OfferedDraft[]>([])
  const [copiedDraftId, setCopiedDraftId] = useState<string>()

  // The draft of this visit. The form sends its ID along, so that the server
  // can tell the next visit that it was saved.
  const draftId = useRef('')
  const draftIdInput = useRef<HTMLInputElement>(null)
  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const getContent = () =>
    ref.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      '[name="content"]'
    )?.value

  const setForcePlain = (forcePlain: boolean) => {
    setInitData({
      defaultValue: getContent() ?? props.defaultValue,
      forcePlain,
    })
  }

  useEffect(() => {
    setMounted(true)
  }, [])

  /** Returns whether there is something to lose. */
  const saveDraft = () => {
    clearTimeout(draftTimer.current)
    const content = getContent()
    if (content == null || !draftId.current) return false
    if (sameContent(content, props.defaultValue)) {
      removeDraft(props.pageRef, draftId.current)
      return false
    }
    writeDraft(props.pageRef, {
      id: draftId.current,
      content,
      revision: props.revision,
      savedAt: Date.now(),
    })
    return true
  }

  const offerDrafts = () => {
    const drafts = findDrafts(props.pageRef, {
      content: props.defaultValue,
      revision: props.revision,
      savedDraftId: props.savedDraftId,
    })
    setOfferedDrafts(drafts.filter(({ id }) => id !== draftId.current))
  }

  useEffect(() => {
    if (!props.editable) return
    draftId.current = crypto.randomUUID()
    offerDrafts()
  }, [])

  // Keep a local draft while typing, and warn before leaving with unsaved changes.
  useEffect(() => {
    const container = ref.current
    if (!container || !props.editable) return
    const form = container.closest('form')
    let submitted = false

    const onInput = () => {
      if (submitted) {
        // Still here after a save, for example through the Back button. The
        // next visit drops the saved draft, so this has to be another one.
        submitted = false
        removeDraft(props.pageRef, draftId.current)
        draftId.current = crypto.randomUUID()
      }
      clearTimeout(draftTimer.current)
      draftTimer.current = setTimeout(saveDraft, DRAFT_SAVE_DELAY_MS)
    }

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (submitted || !saveDraft()) return
      e.preventDefault()
      // Older browsers need returnValue set to show the prompt.
      e.returnValue = ''
    }

    // Astro's router replaces the page without `beforeunload`. Let the browser
    // load the next page instead, so that it asks. The router has already
    // changed the address for the Back button, so there only keep the draft.
    const onRouterLeave = (e: Event) => {
      if (submitted || !saveDraft()) return
      const { navigationType } = e as Event & { navigationType?: string }
      if (navigationType !== 'traverse') e.preventDefault()
    }

    // Keep the draft: if saving fails, the next visit can still offer it.
    const onSubmit = () => {
      saveDraft()
      draftIdInput.current!.value = draftId.current
      submitted = true
    }

    container.addEventListener('input', onInput)
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('astro:before-preparation', onRouterLeave)
    form?.addEventListener('submit', onSubmit)
    return () => {
      clearTimeout(draftTimer.current)
      container.removeEventListener('input', onInput)
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('astro:before-preparation', onRouterLeave)
      form?.removeEventListener('submit', onSubmit)
    }
  }, [])

  const restoreDraft = (draft: OfferedDraft) => {
    // What was typed in the meantime becomes a draft to choose from.
    saveDraft()
    draftId.current = draft.id
    setInitData(data => ({ ...data, defaultValue: draft.content }))
    setEditorKey(key => key + 1)
    offerDrafts()
  }

  const discardDraft = (draft: OfferedDraft) => {
    removeDraft(props.pageRef, draft.id)
    setOfferedDrafts(drafts => drafts.filter(({ id }) => id !== draft.id))
  }

  const copyDraft = async (draft: OfferedDraft) => {
    try {
      await navigator.clipboard.writeText(draft.content)
      setCopiedDraftId(draft.id)
    } catch {
      setCopiedDraftId(undefined)
    }
  }

  const { font } = useStore(EditorSettings)

  function updateFont(e: React.ChangeEvent<HTMLInputElement>) {
    const checkbox = e.target as HTMLInputElement
    EditorSettings.setKey('font', checkbox.checked ? 'mono' : 'sans')
  }

  return (
    <>
      <input type="hidden" name="draft" ref={draftIdInput} />
      {offeredDrafts.map(draft => (
        <div
          key={draft.id}
          data-wiki-draft
          className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-sm"
        >
          <span className="mr-auto">
            {draft.status === 'restore'
              ? `You have unsaved changes from ${formatTime(draft.savedAt)}.`
              : `You have unsaved changes from ${formatTime(draft.savedAt)}, but someone has saved this page since then. Copy your draft and merge it by hand.`}
          </span>
          {draft.status === 'restore' ? (
            <button
              type="button"
              className="rounded-md bg-[#1c1916] px-3 py-1 text-white"
              onClick={() => restoreDraft(draft)}
            >
              Restore
            </button>
          ) : (
            <button
              type="button"
              className="rounded-md bg-[#1c1916] px-3 py-1 text-white"
              onClick={() => copyDraft(draft)}
            >
              {copiedDraftId === draft.id ? 'Copied' : 'Copy draft'}
            </button>
          )}
          <button
            type="button"
            className="rounded-md border border-neutral-400 px-3 py-1"
            onClick={() => discardDraft(draft)}
          >
            Discard
          </button>
        </div>
      ))}

      <EditorControls
        mounted={mounted}
        font={font}
        updateFont={updateFont}
        forcePlain={initData.forcePlain}
        setForcePlain={setForcePlain}
      />

      <div ref={ref}>
        <EditorView
          key={editorKey}
          editable={props.editable}
          defaultValue={initData.defaultValue}
          forcePlain={initData.forcePlain}
        />
      </div>
    </>
  )
}

function formatTime(timestamp: number) {
  return new Date(timestamp).toLocaleString()
}
