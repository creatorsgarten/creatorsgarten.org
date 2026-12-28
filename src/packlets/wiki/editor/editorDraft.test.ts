import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkDraft,
  findDrafts,
  readDrafts,
  removeDraft,
  sameContent,
  writeDraft,
  type EditorDraft,
} from './editorDraft'

const draft = (over: Partial<EditorDraft> = {}): EditorDraft => ({
  id: 'draft1',
  content: 'new text',
  revision: 'rev1',
  savedAt: 0,
  ...over,
})

describe('checkDraft', () => {
  it('drops a draft that matches the page', () => {
    expect(
      checkDraft(draft({ content: 'a\r\nb' }), {
        content: 'a\nb',
        revision: 'rev2',
      })
    ).toBe('drop')
  })

  it('offers to restore a draft on the same revision', () => {
    expect(checkDraft(draft(), { content: 'old', revision: 'rev1' })).toBe(
      'restore'
    )
  })

  it('offers to restore a draft of a page that does not exist yet', () => {
    expect(checkDraft(draft({ revision: undefined }), { content: '' })).toBe(
      'restore'
    )
  })

  it('drops a saved draft, also when someone changed the page after', () => {
    expect(
      checkDraft(draft(), {
        content: 'theirs',
        revision: 'rev3',
        savedDraftId: 'draft1',
      })
    ).toBe('drop')
  })

  it('marks a draft as outdated when someone else saved', () => {
    expect(
      checkDraft(draft(), {
        content: 'theirs',
        revision: 'rev2',
        savedDraftId: 'an older draft',
      })
    ).toBe('outdated')
  })
})

describe('sameContent', () => {
  it('ignores CRLF vs LF', () => {
    expect(sameContent('a\r\nb', 'a\nb')).toBe(true)
    expect(sameContent('a', 'b')).toBe(false)
  })
})

describe('stored drafts', () => {
  const stored = new Map<string, string>()

  beforeEach(() => {
    stored.clear()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the drafts of other visits', () => {
    writeDraft('Page', draft({ content: 'old draft' }))
    writeDraft('Page', draft({ id: 'draft2', content: 'a' }))
    writeDraft('Page', draft({ id: 'draft2', content: 'ab' }))
    expect(readDrafts('Page').map(({ content }) => content)).toEqual([
      'old draft',
      'ab',
    ])

    removeDraft('Page', 'draft2')
    expect(readDrafts('Page')).toEqual([draft({ content: 'old draft' })])
    removeDraft('Page', 'draft1')
    expect(stored.size).toBe(0)
  })

  it('offers the newest draft first, and forgets the ones to drop', () => {
    writeDraft('Page', draft({ savedAt: 1 }))
    writeDraft('Page', draft({ id: 'saved', content: 'saved', savedAt: 2 }))
    writeDraft('Page', draft({ id: 'theirs', revision: 'rev0', savedAt: 3 }))
    writeDraft('Page', draft({ id: 'same', content: 'page', savedAt: 4 }))
    const offered = findDrafts('Page', {
      content: 'page',
      revision: 'rev1',
      savedDraftId: 'saved',
    })
    expect(offered.map(({ id, status }) => [id, status])).toEqual([
      ['theirs', 'outdated'],
      ['draft1', 'restore'],
    ])
    expect(readDrafts('Page').map(({ id }) => id)).toEqual(['draft1', 'theirs'])
  })

  it('ignores what it cannot read', () => {
    stored.set('wiki-draft:Page', 'not JSON')
    expect(readDrafts('Page')).toEqual([])
    stored.set('wiki-draft:Page', '{"content":"no list"}')
    expect(readDrafts('Page')).toEqual([])
    writeDraft('Page', draft())
    expect(readDrafts('Page')).toEqual([draft()])
  })
})
