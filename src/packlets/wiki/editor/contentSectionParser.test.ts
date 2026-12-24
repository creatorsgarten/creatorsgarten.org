import { describe, expect, it } from 'vitest'
import { parseContentSections } from './contentSectionParser'

describe('parseContentSections', () => {
  it('gives an empty page one empty section to type in', () => {
    const empty = [{ id: 'body0', text: '', mode: 'rich' }]
    expect(parseContentSections('')).toEqual(empty)
    expect(parseContentSections('\n\n')).toEqual(empty)
  })

  it('gives a page with only front matter a section to type in', () => {
    const frontMatter = '---\ntitle: Hello\n---\n'
    expect(parseContentSections(frontMatter)).toEqual([
      { id: 'frontmatter', text: frontMatter, mode: 'plain' },
      { id: 'body0', text: '', mode: 'rich' },
    ])
  })

  it('leaves out blank parts when the page has other content', () => {
    const table =
      '<!-- wysiwyg-ignore-start -->\n| a |\n<!-- wysiwyg-ignore-end -->'
    expect(parseContentSections(table)).toEqual([
      { id: 'body1', text: '| a |', mode: 'plain' },
    ])
    expect(parseContentSections(`Before\n\n${table}\n\nAfter`)).toEqual([
      { id: 'body0', text: 'Before', mode: 'rich' },
      { id: 'body1', text: '| a |', mode: 'plain' },
      { id: 'body2', text: 'After', mode: 'rich' },
    ])
  })
})
