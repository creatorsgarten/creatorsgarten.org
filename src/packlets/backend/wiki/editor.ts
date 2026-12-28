/** Editing the wiki in a browser. */
import { contentsgarten } from '$constants/contentsgarten'
import type { Timing } from '$functions/wiki/saveTimings'
import { saveWikiPage } from '$functions/wiki/saveWikiPage'
import { z } from 'zod'
import { getAuthenticatedUser } from '../auth/getAuthenticatedUser'
import { getEditAccess, getEditToken } from './getEditAccess'
import { toWikiApiError } from './toWikiApiError'

export const saveEditedPageSchema = z.object({
  pageRef: z.string(),
  content: z.string(),
  /** The revision that the change is based on. Leave it out for a new page. */
  oldRevision: z.string().optional(),
})

/** Checks whether someone may edit the wiki, before they try. */
export async function getEditPermission(loginToken: string | undefined) {
  const access = await getEditAccess(await getAuthenticatedUser(loginToken))
  return access.granted
    ? { granted: true, reason: undefined }
    : { granted: false, reason: access.reason }
}

export async function saveEditedPage(
  loginToken: string | undefined,
  input: z.infer<typeof saveEditedPageSchema>
) {
  const timings: Timing[] = []
  const user = await getAuthenticatedUser(loginToken)
  const wiki = contentsgarten(await getEditToken(user, timings))
  const saved = await saveWikiPage(wiki, {
    pageRef: input.pageRef,
    newContent: input.content,
    oldRevision: input.oldRevision,
  }).catch(error => {
    throw toWikiApiError(error)
  })
  return { ...saved, timings: [...timings, ...saved.timings] }
}
