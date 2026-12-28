import type { AuthenticatedUser } from '$types/AuthenticatedUser'
import type { GitHubTeam } from '$types/mongo/GitHubTeam'
import jwt from 'jsonwebtoken'
import { generateKeyPairSync } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createKeyPair = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  })
const site = createKeyPair()
const gitHubApp = createKeyPair()

const env = {
  JWT_PRIVATE_KEY: site.privateKey,
  GITHUB_APP_ID: '12345' as string | undefined,
  GITHUB_APP_PRIVATE_KEY: '' as string | undefined,
}
vi.doMock('astro:env/server', () => ({
  get JWT_PRIVATE_KEY() {
    return env.JWT_PRIVATE_KEY
  },
  get GITHUB_APP_ID() {
    return env.GITHUB_APP_ID
  },
  get GITHUB_APP_PRIVATE_KEY() {
    return env.GITHUB_APP_PRIVATE_KEY
  },
}))

/** The list in the database */
let stored: GitHubTeam | null
vi.doMock('$constants/mongo', () => ({
  collections: {
    gitHubTeams: {
      findOne: async () => stored,
      updateOne: async (
        filter: { _id: string },
        update: { $set: Omit<GitHubTeam, '_id'> }
      ) => {
        stored = { ...filter, ...update.$set }
      },
    },
  },
}))

const { getEditAccess, getEditToken } = await import('./getEditAccess')

// --- GitHub ------------------------------------------------------------------

/** GitHub IDs of the people in the team */
let team: number[]
/** The page of the team's list that GitHub fails to give */
let brokenPage: number | undefined
let timesAsked: number

const login = (id: number) => `user-${id}`

async function gitHub(input: string, init: RequestInit) {
  const { pathname, searchParams } = new URL(input)
  const token = new Headers(init.headers)
    .get('authorization')!
    .replace('Bearer ', '')
  if (pathname === '/orgs/creatorsgarten/teams/creators/members') {
    expect(token).toBe('installation-token')
    const page = Number(searchParams.get('page'))
    const perPage = Number(searchParams.get('per_page'))
    if (page === brokenPage) return new Response('Oops', { status: 502 })
    return Response.json(
      team
        .slice((page - 1) * perPage, page * perPage)
        .map(id => ({ id, login: login(id), type: 'User' }))
    )
  }
  try {
    const { iss } = jwt.verify(token, gitHubApp.publicKey) as jwt.JwtPayload
    expect(iss).toBe('12345')
  } catch {
    return new Response('Bad credentials', { status: 401 })
  }
  if (pathname === '/orgs/creatorsgarten/installation') {
    timesAsked++
    return Response.json({ id: 7 })
  }
  expect(pathname).toBe('/app/installations/7/access_tokens')
  expect(JSON.parse(String(init.body))).toEqual({
    permissions: { members: 'read' },
  })
  return Response.json({ token: 'installation-token' })
}

// --- Tests -------------------------------------------------------------------

const person = (gitHubId?: number) =>
  ({
    sub: '507f1f77bcf86cd799439011',
    uid: 1,
    name: 'Someone',
    email: 'someone@example.com',
    avatar: '',
    connections: {
      github: gitHubId ? { id: gitHubId, username: 'old-name' } : undefined,
    },
  }) as unknown as AuthenticatedUser

/** Returns what stops the site from checking, if there is a problem. */
const ask = async (gitHubId: number) => {
  const access = await getEditAccess(person(gitHubId))
  return 'problem' in access ? access.problem : access.granted
}

const minutes = (count: number) => vi.advanceTimersByTime(count * 60_000)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T05:00:00Z') })
  vi.stubGlobal('fetch', gitHub)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  env.GITHUB_APP_ID = '12345'
  env.GITHUB_APP_PRIVATE_KEY = Buffer.from(gitHubApp.privateKey).toString(
    'base64'
  )
  stored = null
  team = [1, 2]
  brokenPage = undefined
  timesAsked = 0
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('getEditAccess', () => {
  it('gives a token that only says to the wiki that this person may edit', async () => {
    const access = await getEditAccess(person(1))
    if (access.granted !== true) throw new Error('Not granted')
    const claims = jwt.verify(access.token, site.publicKey, {
      algorithms: ['RS256'],
    })
    const now = Date.now() / 1000
    expect(claims).toEqual({
      iss: 'https://creatorsgarten.org',
      aud: 'https://wiki.creatorsgarten.org',
      sub: '507f1f77bcf86cd799439011',
      name: 'Someone',
      scope: 'wiki:edit',
      // The name that GitHub gives now, not the one from the last login
      connections: { github: { id: 1, username: 'user-1' } },
      iat: now,
      exp: now + 300,
    })
    expect(jwt.decode(access.token, { complete: true })?.header.kid).toBe(
      'riffy1'
    )
  })

  it('says what is missing', async () => {
    expect(await getEditAccess(null)).toEqual({
      granted: false,
      reason: "You're not logged in",
    })
    expect(await getEditAccess(person())).toMatchObject({
      granted: false,
      reason: expect.stringContaining('Not authenticated'),
    })
    expect(timesAsked).toBe(0)
    expect(await getEditAccess(person(3))).toMatchObject({
      granted: false,
      reason: expect.stringContaining('You should be in the "creators" team'),
    })
  })

  it.each(['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY'] as const)(
    'needs %s',
    async name => {
      for (const value of [undefined, '']) {
        env[name] = value
        expect(await ask(1)).toContain('are not set')
      }
      expect(timesAsked).toBe(0)
    }
  )

  it('takes the key as it is in the file, too', async () => {
    for (const key of [
      gitHubApp.privateKey,
      gitHubApp.privateKey.replaceAll('\n', '\\n'),
    ]) {
      stored = null
      env.GITHUB_APP_PRIVATE_KEY = key
      expect(await ask(1)).toBe(true)
    }
  })

  it('says that it cannot check when the key does not work', async () => {
    env.GITHUB_APP_PRIVATE_KEY = 'bm90IGEga2V5'
    expect(await ask(1)).toEqual(expect.any(String))
    env.GITHUB_APP_PRIVATE_KEY = site.privateKey
    expect(await getEditAccess(person(1))).toEqual({
      granted: false,
      reason: expect.stringContaining('cannot check who may edit'),
      problem: 'GitHub answered with 401 to /orgs/creatorsgarten/installation',
    })
    await expect(getEditToken(person(1), [])).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    })
    expect(stored).toBeNull()
  })

  it('reads all pages of a big team', async () => {
    team = Array.from({ length: 200 }, (_, index) => index + 1)
    expect(await ask(200)).toBe(true)
    expect(stored?.members).toHaveLength(200)
  })

  it('does not ask GitHub again within 5 minutes', async () => {
    await ask(1)
    minutes(4.9)
    expect(await ask(2)).toBe(true)
    expect(timesAsked).toBe(1)
  })

  it('goes by an older list, and gets a new one at the same time', async () => {
    await ask(1)
    team = [2]
    minutes(6)
    expect(await ask(1)).toBe(true)
    await vi.waitFor(() => expect(stored?.members).toHaveLength(1))
    expect(await ask(1)).toBe(false)
  })

  it('looks again for someone who just joined, once a minute', async () => {
    expect(await ask(3)).toBe(false)
    team = [1, 2, 3]
    expect(await ask(3)).toBe(false)
    expect(timesAsked).toBe(1)
    minutes(1)
    expect(await ask(3)).toBe(true)
  })

  it('does not go by a list from a day ago', async () => {
    await ask(1)
    team = [2]
    minutes(24 * 60)
    expect(await ask(1)).toBe(false)
  })

  it('asks GitHub once for people who come at the same time', async () => {
    expect(await Promise.all([ask(1), ask(2), ask(3)])).toEqual([
      true,
      true,
      false,
    ])
    expect(timesAsked).toBe(1)
  })

  it.each([
    ['fails', () => (brokenPage = 1)],
    [
      'gives only a part of the list',
      () => {
        team = Array.from({ length: 150 }, (_, index) => index + 10)
        brokenPage = 2
      },
    ],
    ['gives an empty list', () => (team = [])],
  ])('keeps the list when GitHub %s', async (_, breakGitHub) => {
    await ask(1)
    const before = stored
    breakGitHub()
    minutes(6)
    expect(await ask(1)).toBe(true)
    expect(await ask(3)).toBe(false)
    expect(stored).toBe(before)

    // After a day, there is nothing left to go by.
    minutes(24 * 60)
    expect(await ask(1)).toEqual(expect.any(String))
    expect(stored).toBe(before)
  })
})
