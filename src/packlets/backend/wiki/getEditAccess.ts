import type { AuthenticatedUser } from '$types/AuthenticatedUser'
import type { Timing } from '$functions/wiki/saveTimings'
import type { GitHubTeamMember } from '$types/mongo/GitHubTeam'
import { findCreator } from './creatorsTeam'
import { canReadTeams } from './fetchTeamMembers'
import { mintEditToken } from './mintEditToken'

export type EditAccess =
  /** The token says that this person may edit. */
  | { granted: true; token: string }
  /** `getEditRequirements` turns the reason into what to do about it. */
  | { granted: false; reason: string }
  /** This site cannot tell. The wiki asks GitHub itself. */
  | { granted: 'ask-wiki'; problem?: string }

export async function getEditAccess(
  user: AuthenticatedUser | null,
  timings: Timing[] = []
): Promise<EditAccess> {
  if (!canReadTeams()) return { granted: 'ask-wiki' }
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
      granted: 'ask-wiki',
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
