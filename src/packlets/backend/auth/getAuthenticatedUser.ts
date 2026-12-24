import { JWT_PRIVATE_KEY } from 'astro:env/server'
import jwt from 'jsonwebtoken'

import type { AuthenticatedUser } from '$types/AuthenticatedUser'

const site = 'https://creatorsgarten.org'

const verify = (token: string, audience?: string) => {
  try {
    return jwt.verify(token, JWT_PRIVATE_KEY!.replaceAll(/\\n/g, '\n'), {
      algorithms: ['RS256'],
      issuer: site,
      audience,
    }) as jwt.JwtPayload
  } catch (e) {
    console.error('Error verifying token:', e)
    return null
  }
}

/**
 * Returns who is logged in to this site. Only accepts the tokens that
 * `finalizeAuthentication` makes, not those that `mintIdToken` makes for apps.
 */
export const getAuthenticatedUser = async (
  token?: string
): Promise<AuthenticatedUser | null> => {
  const claims = token ? verify(token, site) : null
  // A login also has a `uid`, which tokens for apps do not have.
  if (!claims || !Number.isInteger(claims.uid)) return null
  return claims as AuthenticatedUser
}

/**
 * Returns what a token from this site says, whoever it is for. This does not
 * mean that someone is logged in here.
 */
export const getUserInfo = async (
  token?: string
): Promise<jwt.JwtPayload | null> => (token ? verify(token) : null)
