import { useEffect, useRef, useState } from 'react'
import { useStore } from '@nanostores/react'
import { EditorSettings } from './editorSettings'
import { EditorView } from './EditorView'
import { EditorControls } from './EditorControls'
import {
  checkDraft,
  clearDraft,
  readDraft,
  sameContent,
  writeDraft,
  type EditorDraft,
} from './editorDraft'

export interface EditorTextareaProps {
  editable: boolean
  defaultValue: string
  pageRef: string
  revision?: string | undefined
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
  const [pendingDraft, setPendingDraft] = useState<{
    draft: EditorDraft
    status: 'restore' | 'outdated'
  }>()
  const [copied, setCopied] = useState(false)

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

  // Look for an unsaved draft from an earlier visit.
  useEffect(() => {
    if (!props.editable) return
    const draft = readDraft(props.pageRef)
    const status = checkDraft(draft, {
      content: props.defaultValue,
      revision: props.revision,
    })
    if (status === 'drop' || !draft) {
      clearDraft(props.pageRef)
    } else {
      setPendingDraft({ draft, status })
    }
  }, [props.editable, props.pageRef, props.revision, props.defaultValue])

  // Keep a local draft while typing, and warn before leaving with unsaved changes.
  useEffect(() => {
    const container = ref.current
    if (!container || !props.editable) return
    const form = container.closest('form')
    let timer: ReturnType<typeof setTimeout> | undefined
    let submitting = false

    const saveDraft = (submitted = false) => {
      const content = getContent()
      if (content == null) return
      if (sameContent(content, props.defaultValue)) {
        clearDraft(props.pageRef)
        return
      }
      writeDraft(props.pageRef, {
        content,
        revision: props.revision,
        savedAt: Date.now(),
        submitted,
      })
    }

    const onInput = () => {
      clearTimeout(timer)
      timer = setTimeout(() => saveDraft(), DRAFT_SAVE_DELAY_MS)
    }

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (submitting) return
      clearTimeout(timer)
      saveDraft()
      const content = getContent()
      if (content != null && !sameContent(content, props.defaultValue)) {
        e.preventDefault()
        // Older browsers need returnValue set to show the prompt.
        e.returnValue = ''
      }
    }

    // Keep the draft (marked as submitted) until the save is confirmed:
    // if saving fails, the next visit can still restore it.
    const onSubmit = () => {
      submitting = true
      clearTimeout(timer)
      saveDraft(true)
    }

    container.addEventListener('input', onInput)
    window.addEventListener('beforeunload', onBeforeUnload)
    form?.addEventListener('submit', onSubmit)
    return () => {
      clearTimeout(timer)
      container.removeEventListener('input', onInput)
      window.removeEventListener('beforeunload', onBeforeUnload)
      form?.removeEventListener('submit', onSubmit)
    }
  }, [props.editable, props.pageRef, props.revision, props.defaultValue])

  const restoreDraft = () => {
    if (!pendingDraft) return
    setInitData(data => ({ ...data, defaultValue: pendingDraft.draft.content }))
    setEditorKey(key => key + 1)
    setPendingDraft(undefined)
  }

  const discardDraft = () => {
    clearDraft(props.pageRef)
    setPendingDraft(undefined)
  }

  const copyDraft = async () => {
    if (!pendingDraft) return
    try {
      await navigator.clipboard.writeText(pendingDraft.draft.content)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  const { font } = useStore(EditorSettings)

  function updateFont(e: React.ChangeEvent<HTMLInputElement>) {
    const checkbox = e.target as HTMLInputElement
    EditorSettings.setKey('font', checkbox.checked ? 'mono' : 'sans')
  }

  return (
    <>
      {pendingDraft && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-sm">
          <span className="mr-auto">
            {pendingDraft.status === 'restore'
              ? `You have unsaved changes from ${formatTime(pendingDraft.draft.savedAt)}.`
              : `You have unsaved changes from ${formatTime(pendingDraft.draft.savedAt)}, but someone has saved this page since then. Copy your draft and merge it by hand.`}
          </span>
          {pendingDraft.status === 'restore' ? (
            <button
              type="button"
              className="rounded-md bg-[#1c1916] px-3 py-1 text-white"
              onClick={restoreDraft}
            >
              Restore
            </button>
          ) : (
            <button
              type="button"
              className="rounded-md bg-[#1c1916] px-3 py-1 text-white"
              onClick={copyDraft}
            >
              {copied ? 'Copied' : 'Copy draft'}
            </button>
          )}
          <button
            type="button"
            className="rounded-md border border-neutral-400 px-3 py-1"
            onClick={discardDraft}
          >
            Discard
          </button>
        </div>
      )}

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
