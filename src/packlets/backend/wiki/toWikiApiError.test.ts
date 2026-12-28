import { ContentsgartenError } from '$constants/contentsgarten'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toWikiApiError } from './toWikiApiError'

vi.mock('astro:env/server', () => ({ CONTENT_API_URL: 'https://wiki.test' }))
afterEach(() => vi.restoreAllMocks())

describe('toWikiApiError', () => {
  it.each([
    ['an older version', 409, 'wiki/A.md does not match 1a2b3c'],
    ['a new page that exists', 422, `Invalid request. "sha" wasn't supplied.`],
  ])('reports a conflict for %s', (_, status, body) => {
    expect(toWikiApiError(new ContentsgartenError(status, body))).toMatchObject(
      { code: 'CONFLICT' }
    )
  })

  it('does not call other refusals a conflict', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(
      toWikiApiError(new ContentsgartenError(422, { type: 'validation' }))
    ).toMatchObject({ code: 'INTERNAL_SERVER_ERROR' })
    expect(
      toWikiApiError(new ContentsgartenError(403, { error: 'No' }))
    ).toMatchObject({ code: 'FORBIDDEN', message: 'No' })
  })
})
