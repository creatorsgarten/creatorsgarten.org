import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkDraft,
  findDrafts,
  readDrafts,
  removeDraft,
  writeDraft,
  type EditorDraft,
} from './editorDraft'

const base = { content: 'one\ntwo\nthree', revision: 'rev1' }

const draft = (over: Partial<EditorDraft> = {}): EditorDraft => ({
  id: 'draft1',
  content: 'ONE\ntwo\nthree',
  base,
  savedAt: 0,
  ...over,
})

describe('checkDraft', () => {
  it('drops a draft that matches the page', () => {
    const content = 'ONE\r\ntwo\r\nthree'
    expect(checkDraft(draft(), { content, revision: 'rev2' })).toBeUndefined()
  })

  it('restores a draft when the page has not changed', () => {
    expect(checkDraft(draft(), base)).toMatchObject({
      status: 'restore',
      restored: 'ONE\ntwo\nthree',
    })
  })

  it('restores a draft of a page that does not exist yet', () => {
    expect(
      checkDraft(draft({ base: { content: '' } }), { content: '' })
    ).toMatchObject({ status: 'restore' })
  })

  it('adds a draft to a change by someone else', () => {
    expect(
      checkDraft(draft(), { content: 'one\ntwo\nTHREE', revision: 'rev2' })
    ).toMatchObject({ status: 'merge', restored: 'ONE\ntwo\nTHREE' })
  })

  it('drops a draft that was saved before someone else changed the page', () => {
    expect(
      checkDraft(draft(), { content: 'ONE\ntwo\nTHREE', revision: 'rev3' })
    ).toBeUndefined()
  })

  it('does not replace a change in the same place', () => {
    expect(
      checkDraft(draft(), { content: '1\ntwo\nthree', revision: 'rev2' })
    ).toMatchObject({ status: 'outdated', content: 'ONE\ntwo\nthree' })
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
    writeDraft('Page', draft({ id: 'newer', savedAt: 3 }))
    writeDraft('Page', draft({ id: 'same', content: base.content, savedAt: 4 }))
    const offered = findDrafts('Page', base)
    expect(offered.map(({ id }) => id)).toEqual(['newer', 'draft1'])
    expect(readDrafts('Page').map(({ id }) => id)).toEqual(['draft1', 'newer'])
  })

  it('ignores what it cannot read', () => {
    stored.set('wiki-draft:Page', 'not JSON')
    expect(readDrafts('Page')).toEqual([])
    stored.set('wiki-draft:Page', '{"content":"no list"}')
    expect(readDrafts('Page')).toEqual([])
    // The first version of drafts did not have the page they are based on.
    stored.set('wiki-draft:Page', '[{"id":"a","content":"b","revision":"c"}]')
    expect(readDrafts('Page')).toEqual([])
    writeDraft('Page', draft())
    expect(readDrafts('Page')).toEqual([draft()])
  })
})
