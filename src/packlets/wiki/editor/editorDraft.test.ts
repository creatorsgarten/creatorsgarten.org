import { describe, expect, it } from 'vitest'
import { checkDraft, sameContent } from './editorDraft'

const draft = (
  over: Partial<Parameters<typeof checkDraft>[0] & object> = {}
) => ({
  content: 'new text',
  revision: 'rev1',
  savedAt: 0,
  ...over,
})

describe('checkDraft', () => {
  it('drops when there is no draft', () => {
    expect(checkDraft(undefined, { content: 'a', revision: 'rev1' })).toBe(
      'drop'
    )
  })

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

  it('offers to restore when the save failed (same revision)', () => {
    expect(
      checkDraft(draft({ submitted: true }), {
        content: 'old',
        revision: 'rev1',
      })
    ).toBe('restore')
  })

  it('drops a submitted draft once the revision moved on', () => {
    expect(
      checkDraft(draft({ submitted: true }), {
        content: 'saved',
        revision: 'rev2',
      })
    ).toBe('drop')
  })

  it('marks a draft as outdated when someone else saved', () => {
    expect(checkDraft(draft(), { content: 'theirs', revision: 'rev2' })).toBe(
      'outdated'
    )
  })
})

describe('sameContent', () => {
  it('ignores CRLF vs LF', () => {
    expect(sameContent('a\r\nb', 'a\nb')).toBe(true)
    expect(sameContent('a', 'b')).toBe(false)
  })
})
