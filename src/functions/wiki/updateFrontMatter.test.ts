import type { AstroGlobal } from 'astro'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const page = { content: '', revision: 'r1' }
const updateWiki = vi.hoisted(() => vi.fn())
vi.mock('./updateWiki', () => ({ updateWiki }))
vi.mock('$constants/contentsgarten', () => ({
  contentsgarten: () => ({
    view: { query: async () => ({ file: page }) },
  }),
}))

const { updateFrontMatter } = await import('./updateFrontMatter')

const rename = () =>
  updateFrontMatter(
    'People/mali',
    frontMatter => {
      frontMatter.image = 'https://example.com/new.png'
    },
    {} as AstroGlobal
  )

describe('updateFrontMatter', () => {
  beforeEach(() => updateWiki.mockReset())

  it('saves the changed front matter and keeps the content', async () => {
    page.content = '---\nimage: https://example.com/old.png\n---\n\nHello\n'
    expect(await rename()).toEqual({ success: true })
    expect(updateWiki).toHaveBeenCalledWith(
      'People/mali',
      '---\nimage: https://example.com/new.png\n---\n\nHello\n',
      'r1',
      expect.anything()
    )
  })

  it('does not run code in the front matter', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    page.content = '---js\n{ image: (globalThis.pwned = "yes") }\n---\nHello'
    expect((await rename()).success).toBe(false)
    expect(globalThis).not.toHaveProperty('pwned')
    expect(updateWiki).not.toHaveBeenCalled()
  })
})
