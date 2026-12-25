import { ContentsgartenError } from '$constants/contentsgarten'
import { ApiError } from '../apiError'

export const changedMeanwhile = () =>
  new ApiError({
    code: 'CONFLICT',
    message: 'The page has changed since you read it',
  })

/** Says what went wrong when the wiki did not save a page. */
export function toWikiApiError(error: unknown) {
  if (!(error instanceof ContentsgartenError)) return error
  // GitHub refuses a save that is based on an older version (409), and one that
  // creates a page that exists (422, because it has no version, or `sha`).
  if (
    error.status === 409 ||
    (error.status === 422 && error.message.includes('sha'))
  ) {
    return changedMeanwhile()
  }
  const { error: message } = (error.body ?? {}) as { error?: unknown }
  if (error.status === 403 && typeof message === 'string') {
    return new ApiError({ code: 'FORBIDDEN', message })
  }
  console.error(error)
  return new ApiError({
    code: 'INTERNAL_SERVER_ERROR',
    message: `The wiki answered with an error (${error.status}). Check the page before you try again, because the change may be saved`,
  })
}
