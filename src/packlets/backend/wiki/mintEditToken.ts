import type { AuthenticatedUser } from '$types/AuthenticatedUser'
import type { GitHubTeamMember } from '$types/mongo/GitHubTeam'
import { JWT_PRIVATE_KEY } from 'astro:env/server'
import jwt from 'jsonwebtoken'

/**
 * Tells the wiki that someone may edit. Check that first.
 *
 * Only the backend uses this token. It must not reach a browser, an agent or an
 * app. They get theirs from `mintIdToken`, which never adds a `scope`.
 */
export const mintEditToken = (
  user: AuthenticatedUser,
  gitHub: GitHubTeamMember
) =>
  jwt.sign(
    {
      sub: user.sub,
      name: user.name,
      connections: { github: { id: gitHub.id, username: gitHub.login } },
      scope: 'wiki:edit',
    },
    JWT_PRIVATE_KEY!.replaceAll(/\\n/g, '\n'),
    {
      algorithm: 'RS256',
      keyid: 'riffy1',
      issuer: 'https://creatorsgarten.org',
      audience: 'https://wiki.creatorsgarten.org',
      expiresIn: '5m',
    }
  )
