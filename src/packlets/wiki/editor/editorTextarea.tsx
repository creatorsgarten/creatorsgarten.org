import { useEffect, useRef, useState } from 'react'
import { useStore } from '@nanostores/react'
import { DraftBanner } from './DraftBanner'
import { EditorSettings } from './editorSettings'
import { EditorView } from './EditorView'
import { EditorControls } from './EditorControls'
import {
  findDrafts,
  removeDraft,
  writeDraft,
  type OfferedDraft,
} from './editorDraft'
import { sameText } from './mergeText'
import { savePage, type PageVersion } from './savePage'
import { SaveNotice, type SaveNoticeState } from './SaveNotice'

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
 * Main editor component that combines controls and the editor view, and saves
 * the page
 */
export function EditorTextarea(props: EditorTextareaProps) {
  const { editable, pageRef } = props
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
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<SaveNoticeState>()

  /** The stored page that the text in the editor is based on. */
  const page = useRef<PageVersion>({
    content: props.defaultValue,
    revision: props.revision,
  })
  /** The draft of this visit. */
  const draftId = useRef('')
  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** Set when we load another page ourselves, so there is nothing to ask. */
  const leaving = useRef(false)

  const getContent = () =>
    ref.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      '[name="content"]'
    )?.value

  const replaceContent = (defaultValue: string) => {
    setInitData(data => ({ ...data, defaultValue }))
    setEditorKey(key => key + 1)
  }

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
    if (sameText(content, page.current.content)) {
      removeDraft(pageRef, draftId.current)
      return false
    }
    writeDraft(pageRef, {
      id: draftId.current,
      content,
      base: page.current,
      savedAt: Date.now(),
    })
    return true
  }

  const offerDrafts = () => {
    const drafts = findDrafts(pageRef, page.current)
    setOfferedDrafts(drafts.filter(({ id }) => id !== draftId.current))
  }

  useEffect(() => {
    if (!editable) return
    draftId.current = crypto.randomUUID()
    offerDrafts()
  }, [])

  // Keep a local draft while typing, and warn before leaving with unsaved changes.
  useEffect(() => {
    const container = ref.current
    if (!container || !editable) return

    const onInput = () => {
      clearTimeout(draftTimer.current)
      draftTimer.current = setTimeout(saveDraft, DRAFT_SAVE_DELAY_MS)
    }

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!saveDraft() || leaving.current) return
      e.preventDefault()
      // Older browsers need returnValue set to show the prompt.
      e.returnValue = ''
    }

    // Astro's router replaces the page without `beforeunload`. Let the browser
    // load the next page instead, so that it asks. The router has already
    // changed the address for the Back button, so there only keep the draft.
    const onRouterLeave = (e: Event) => {
      if (!saveDraft()) return
      const { navigationType } = e as Event & { navigationType?: string }
      if (navigationType !== 'traverse') e.preventDefault()
    }

    // The Back button can show the editor as it was when it led to the saved
    // page. The page may have changed since then, so load it again.
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted && leaving.current) location.reload()
    }

    container.addEventListener('input', onInput)
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('astro:before-preparation', onRouterLeave)
    return () => {
      clearTimeout(draftTimer.current)
      container.removeEventListener('input', onInput)
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('astro:before-preparation', onRouterLeave)
    }
  }, [])

  const save = async () => {
    const container = ref.current
    const content = getContent()
    if (content == null) return
    setNotice(undefined)
    setSaving(true)
    saveDraft()

    const result = await savePage(pageRef, page.current, content)
    // They went to another page while this was under way.
    if (!container?.isConnected) return
    if (result.status === 'saved') {
      page.current = result.page
      removeDraft(pageRef, draftId.current)
      if (!result.merged) {
        leaving.current = true
        location.assign(`/wiki/${pageRef}`)
        return
      }
      replaceContent(result.page.content)
      setNotice({ status: 'merged' })
      // The other drafts have to be compared with the new version.
      offerDrafts()
    } else {
      setNotice(result)
    }
    setSaving(false)
  }

  // Astro renders the form, so React cannot listen to it.
  const latestSave = useRef(save)
  latestSave.current = save
  useEffect(() => {
    const form = ref.current?.closest('form')
    let busy = false
    const onSubmit = async (e: Event) => {
      e.preventDefault()
      // A second click can come before the button is disabled.
      if (busy) return
      busy = true
      await latestSave.current()
      busy = false
    }
    form?.addEventListener('submit', onSubmit)
    return () => form?.removeEventListener('submit', onSubmit)
  }, [])

  const openLatest = () => {
    saveDraft()
    leaving.current = true
    location.reload()
  }

  const restoreDraft = (draft: OfferedDraft) => {
    // What was typed in the meantime becomes a draft to choose from.
    saveDraft()
    draftId.current = draft.id
    replaceContent(draft.restored)
    offerDrafts()
  }

  const discardDraft = (draft: OfferedDraft) => {
    removeDraft(pageRef, draft.id)
    setOfferedDrafts(drafts => drafts.filter(({ id }) => id !== draft.id))
  }

  const { font } = useStore(EditorSettings)

  function updateFont(e: React.ChangeEvent<HTMLInputElement>) {
    const checkbox = e.target as HTMLInputElement
    EditorSettings.setKey('font', checkbox.checked ? 'mono' : 'sans')
  }

  return (
    <>
      {/* What someone types during a save would get lost, so do not let them. */}
      <div inert={saving} className={saving ? 'opacity-60' : ''}>
        {offeredDrafts.map(draft => (
          <DraftBanner
            key={draft.id}
            draft={draft}
            onRestore={() => restoreDraft(draft)}
            onDiscard={() => discardDraft(draft)}
          />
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
            editable={editable}
            defaultValue={initData.defaultValue}
            forcePlain={initData.forcePlain}
          />
        </div>
      </div>

      {notice && (
        <SaveNotice
          notice={notice}
          pageRef={pageRef}
          getText={getContent}
          onOpenLatest={openLatest}
        />
      )}

      <div className="mt-2">
        <button
          className="rounded-md bg-[#1c1916] px-4 py-2 text-white disabled:cursor-not-allowed disabled:bg-neutral-600"
          type="submit"
          disabled={!editable || saving}
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </>
  )
}
