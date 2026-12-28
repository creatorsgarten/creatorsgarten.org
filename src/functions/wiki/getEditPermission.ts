import type { AstroGlobal } from 'astro'

/** Checks whether the person who is logged in may edit the wiki. */
export async function getEditPermission(Astro: Pick<AstroGlobal, 'locals'>) {
  const { data, error } =
    await Astro.locals.backend.wiki.getEditPermission.get()
  if (error) {
    throw new Error('Unable to check the edit permission', { cause: error })
  }
  return data
}
