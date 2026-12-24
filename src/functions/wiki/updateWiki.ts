import { getContentsgarten } from '../getContentsgarten'
import { saveWikiPage } from './saveWikiPage'
import type { AstroGlobal } from 'astro'

export const updateWiki = async (
  pageRef: string,
  content: string,
  oldRevision: string | undefined,
  Astro: AstroGlobal
) => {
  try {
    const wiki = getContentsgarten(Astro)
    return await saveWikiPage(wiki, {
      pageRef,
      newContent: content,
      oldRevision,
    })
  } catch (e) {
    console.error(e)
    throw new Error('unable-to-edit')
  }
}
