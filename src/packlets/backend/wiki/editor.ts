/** Editing the wiki in a browser. */
import { contentsgarten } from '$constants/contentsgarten'
import type { Timing } from '$functions/wiki/saveTimings'
import { saveWikiPage } from '$functions/wiki/saveWikiPage'
import { z } from 'zod'
import { ApiError } from '../apiError'
import { getAuthenticatedUser } from '../auth/getAuthenticatedUser'
import { getEditAccess } from './getEditAccess'
import { toWikiApiError } from './toWikiApiError'

export const saveEditedPageSchema = z.object({
  pageRef: z.string(),
  content: z.string(),
  /** The revision that the change is based on. Leave it out for a new page. */
  oldRevision: z.string().optional(),
})

/** Checks whether someone may edit a page, before they try. */
export async function getEditPermission(
  loginToken: string | undefined,
  pageRef: string
): Promise<{ granted: boolean; reason?: string }> {
  const access = await getEditAccess(await getAuthenticatedUser(loginToken))
  switch (access.granted) {
    case true:
      return { granted: true }
    case false:
      return { granted: false, reason: access.reason }
    case 'ask-wiki':
      return contentsgarten(loginToken).getEditPermission.query({ pageRef })
  }
}

export async function saveEditedPage(
  loginToken: string | undefined,
  input: z.infer<typeof saveEditedPageSchema>
) {
  const timings: Timing[] = []
  const user = await getAuthenticatedUser(loginToken)
  const access = await getEditAccess(user, timings)
  if (access.granted === false) {
    throw new ApiError({ code: 'FORBIDDEN', message: access.reason })
  }
  const wiki = contentsgarten(
    access.granted === true ? access.token : loginToken
  )
  const saved = await saveWikiPage(wiki, {
    pageRef: input.pageRef,
    newContent: input.content,
    oldRevision: input.oldRevision,
  }).catch(error => {
    throw toWikiApiError(error)
  })
  return { ...saved, timings: [...timings, ...saved.timings] }
}
