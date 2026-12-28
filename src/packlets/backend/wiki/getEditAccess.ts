import type { Timing } from '$functions/wiki/saveTimings'
import type { AuthenticatedUser } from '$types/AuthenticatedUser'
import type { GitHubTeamMember } from '$types/mongo/GitHubTeam'
import { ApiError } from '../apiError'
import { findCreator } from './creatorsTeam'
import { mintEditToken } from './mintEditToken'

export type EditAccess =
  /** The token says that this person may edit. */
  | { granted: true; token: string }
  | {
      granted: false
      /** `getEditRequirements` turns the reason into what to do about it. */
      reason: string
      /** Why the site cannot check the team, if that is the reason */
      problem?: string
    }

/** Checks whether someone may edit the wiki. */
export async function getEditAccess(
  user: AuthenticatedUser | null,
  timings: Timing[] = []
): Promise<EditAccess> {
  if (!user) return { granted: false, reason: "You're not logged in" }

  const gitHubId = user.connections.github?.id
  if (!gitHubId) {
    return {
      granted: false,
      reason: 'Not authenticated: You did not connect your GitHub account',
    }
  }

  const start = performance.now()
  let member: GitHubTeamMember | undefined
  try {
    member = await findCreator(gitHubId)
  } catch (error) {
    console.error('[creators-team] Unable to check the team:', error)
    return {
      granted: false,
      reason:
        'The site cannot check who may edit the wiki right now. Please try again later, or tell us on Discord',
      problem: error instanceof Error ? error.message : String(error),
    }
  }
  timings.push({ name: 'check team', ms: performance.now() - start })
  return member
    ? { granted: true, token: mintEditToken(user, member) }
    : {
        granted: false,
        reason:
          'You should be in the "creators" team to edit the wiki. To join, submit a PR to https://github.com/creatorsgarten/configuration/blob/main/index.ts',
      }
}

/** Returns a token for the wiki, or throws an error that says why not. */
export async function getEditToken(
  user: AuthenticatedUser | null,
  timings: Timing[]
) {
  const access = await getEditAccess(user, timings)
  if (access.granted) return access.token
  throw new ApiError({
    code: access.problem ? 'SERVICE_UNAVAILABLE' : 'FORBIDDEN',
    message: access.reason,
  })
}
