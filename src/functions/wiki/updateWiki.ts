import type { AstroGlobal } from 'astro'
import { purgeFileSystem } from '../fileSystem'

/** Saves a page for the person who is logged in. */
export const updateWiki = async (
  pageRef: string,
  content: string,
  oldRevision: string | undefined,
  Astro: AstroGlobal
) => {
  const { data, error } = await Astro.locals.backend.wiki.savePage.post({
    pageRef,
    content,
    oldRevision,
  })
  if (error) {
    console.error('Unable to save a wiki page:', error.status, error.value)
    throw new Error('unable-to-edit')
  }
  // The backend has done this, but in development it can be on another server.
  await purgeFileSystem(['wiki', pageRef])
  return data
}
