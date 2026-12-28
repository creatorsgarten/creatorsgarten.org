import { describe, expect, it } from 'vitest'
import { mergeText, sameText, withLineEndingsOf } from './mergeText'

describe('mergeText', () => {
  const base = 'title\n\none\ntwo\nthree\n'

  it('keeps changes in different places', () => {
    expect(
      mergeText(
        base,
        'title\n\nONE\ntwo\nthree\n',
        'title\n\none\ntwo\nthree\nfour\n'
      )
    ).toBe('title\n\nONE\ntwo\nthree\nfour\n')
  })

  it('ignores line endings', () => {
    expect(
      mergeText('a\r\nb\r\nc\r\nd', 'A\nb\nc\nd', 'a\r\nb\r\nc\r\nD')
    ).toBe('A\nb\nc\nD')
  })

  it('accepts the same change from both', () => {
    expect(mergeText(base, base + 'new\n', base + 'new\n')).toBe(base + 'new\n')
  })

  it('gives up on different changes in the same place', () => {
    expect(mergeText('a\nb', 'a\nmine', 'a\ntheirs')).toBeUndefined()
    expect(mergeText('', 'my new page', 'their new page')).toBeUndefined()
    // One removes what the other changes.
    expect(mergeText('a\nb\nc', 'a\nc', 'a\nB\nc')).toBeUndefined()
  })
})

it('uses the line endings of the page', () => {
  expect(withLineEndingsOf('a\r\nb', 'x\ny\r\nz')).toBe('x\r\ny\r\nz')
  expect(withLineEndingsOf('a\nb', 'x\r\ny')).toBe('x\ny')
  expect(withLineEndingsOf('', 'x\r\ny')).toBe('x\ny')
  expect(sameText('a\r\nb', 'a\nb')).toBe(true)
  expect(sameText('a', 'b')).toBe(false)
})
