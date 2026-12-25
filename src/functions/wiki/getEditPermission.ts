import type { AstroGlobal } from 'astro'

/** Checks whether the person who is logged in may edit a page. */
export async function getEditPermission(
  pageRef: string,
  Astro: Pick<AstroGlobal, 'locals'>
) {
  const { data, error } = await Astro.locals.backend.wiki.getEditPermission.get(
    { query: { pageRef } }
  )
  if (error) {
    throw new Error('Unable to check the edit permission', { cause: error })
  }
  return data
}
