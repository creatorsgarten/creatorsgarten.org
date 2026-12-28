import type { GitHubTeamMember } from '$types/mongo/GitHubTeam'
import { GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY } from 'astro:env/server'
import jwt from 'jsonwebtoken'

/**
 * Asks GitHub who is in a team, as the GitHub App of this site. Returns the whole
 * list, or throws.
 */
export async function fetchTeamMembers(
  org: string,
  team: string
): Promise<GitHubTeamMember[]> {
  if (!GITHUB_APP_ID || !GITHUB_APP_PRIVATE_KEY) {
    throw new Error('GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY are not set')
  }
  const signal = AbortSignal.timeout(10_000)
  const request = async <T>(path: string, token: string, body?: object) => {
    const response = await fetch(`https://api.github.com${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'creatorsgarten.org',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: body && JSON.stringify(body),
      signal,
    })
    if (!response.ok) {
      throw new Error(`GitHub answered with ${response.status} to ${path}`)
    }
    return (await response.json()) as T
  }

  const appToken = createAppToken()
  const { id } = await request<{ id: number }>(
    `/orgs/${org}/installation`,
    appToken
  )
  const { token } = await request<{ token: string }>(
    `/app/installations/${id}/access_tokens`,
    appToken,
    { permissions: { members: 'read' } }
  )

  const members: GitHubTeamMember[] = []
  const pageSize = 100
  for (let page = 1; ; page++) {
    const found = await request<GitHubTeamMember[]>(
      `/orgs/${org}/teams/${team}/members?per_page=${pageSize}&page=${page}`,
      token
    )
    members.push(...found.map(({ id, login }) => ({ id, login })))
    if (found.length < pageSize) break
  }
  // More likely a mistake than a team without anyone in it.
  if (members.length === 0) throw new Error(`GitHub says ${team} is empty`)
  return members
}

function createAppToken() {
  const now = Math.floor(Date.now() / 1000)
  return jwt.sign(
    // GitHub suggests a minute of margin, in case our clock is ahead.
    { iss: GITHUB_APP_ID, iat: now - 60, exp: now + 540 },
    readPrivateKey(GITHUB_APP_PRIVATE_KEY!),
    { algorithm: 'RS256' }
  )
}

/** Takes the `.pem` file from GitHub, in base64 or as it is. */
const readPrivateKey = (value: string) =>
  value.includes('-----BEGIN')
    ? value.replaceAll('\\n', '\n')
    : Buffer.from(value, 'base64').toString()
