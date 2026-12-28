import { afterEach, describe, expect, it, vi } from 'vitest'
import { savePage } from './savePage'

/** A wiki with one page, which other people change just before our saves. */
function createWiki(content: string, changesByOthers: string[] = []) {
  const wiki = { content, revision: 1, saves: 0 }
  const change = (content: string) => {
    wiki.content = content
    wiki.revision++
  }
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    wiki.saves++
    const input = JSON.parse(init.body as string)
    const changed = changesByOthers.shift()
    if (changed !== undefined) change(changed)
    if (input.oldRevision !== `rev${wiki.revision}`) {
      const latest = { content: wiki.content, revision: `rev${wiki.revision}` }
      return Response.json({ error: 'Changed', latest }, { status: 409 })
    }
    change(input.content)
    return Response.json({ revision: `rev${wiki.revision}` })
  })
  return wiki
}

describe('savePage', () => {
  afterEach(() => vi.unstubAllGlobals())
  const base = { content: 'a\r\nb\r\nc\r\nd\r\ne', revision: 'rev1' }

  it('saves with the line endings of the page', async () => {
    const wiki = createWiki(base.content)
    expect(await savePage('Page', base, 'A\nb\nc\nd\ne')).toEqual({
      status: 'saved',
      page: { content: 'A\r\nb\r\nc\r\nd\r\ne', revision: 'rev2' },
      merged: false,
    })
    expect(wiki.content).toBe('A\r\nb\r\nc\r\nd\r\ne')
  })

  it('adds the change to newer ones, also when they keep coming', async () => {
    const wiki = createWiki(base.content, [
      'a\r\nb\r\nc\r\nd\r\nE',
      'a\r\nb\r\nC\r\nd\r\nE',
    ])
    expect(await savePage('Page', base, 'A\nb\nc\nd\ne')).toMatchObject({
      status: 'saved',
      merged: true,
    })
    expect(wiki.content).toBe('A\r\nb\r\nC\r\nd\r\nE')
    expect(wiki.saves).toBe(3)
  })

  it('saves nothing after a change in the same place', async () => {
    const theirs = 'theirs\r\nb\r\nc\r\nd\r\ne'
    const wiki = createWiki(base.content, [theirs])
    expect(await savePage('Page', base, 'mine\nb\nc\nd\ne')).toEqual({
      status: 'conflict',
    })
    expect(wiki.content).toBe(theirs)
  })

  it('notices that an earlier save worked after all', async () => {
    const wiki = createWiki(base.content, ['A\r\nb\r\nc\r\nd\r\ne'])
    expect(await savePage('Page', base, 'A\nb\nc\nd\ne')).toMatchObject({
      status: 'saved',
      page: { revision: 'rev2' },
      merged: false,
    })
    expect(wiki.saves).toBe(1)
  })

  it('stops when the page never stays the same', async () => {
    const changes = Array.from({ length: 9 }, (_, i) => `a\nb\nc\nd\n${i}`)
    createWiki(base.content, changes)
    expect(await savePage('Page', base, 'A\nb\nc\nd\ne')).toMatchObject({
      status: 'failed',
    })
  })

  it('passes on why the site refused, or that it did not answer', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ error: 'Not in the team' }, { status: 403 })
    )
    expect(await savePage('Page', base, 'x')).toEqual({
      status: 'failed',
      message: 'Not in the team',
    })
    vi.stubGlobal('fetch', async () => new Response('<h1>Bad gateway</h1>'))
    expect(await savePage('Page', base, 'x')).toMatchObject({
      status: 'failed',
      message: expect.stringContaining('did not answer'),
    })
  })
})
