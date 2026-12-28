/**
 * Stand-ins for the web services the backend calls, one entry per origin.
 * A request to an origin that is not listed here is refused (see network.ts).
 *
 * To stub another service, add its origin and answer with the smallest response
 * that the calling code reads.
 */
import jwt from 'jsonwebtoken'
import fs from 'node:fs'
import {
  gitHubAccounts,
  type GitHubAccount,
  isGitHubAccountKey,
  isPersonKey,
  people,
} from './people.ts'

export type Handler = (
  request: Request,
  url: URL
) => Response | Promise<Response>

const notFound = () => Response.json({ error: 'not found' }, { status: 404 })

/**
 * The stub sign-in page hands out codes like `stub-mali`. The code also serves
 * as the access token, so no state has to be kept between the two calls.
 */
async function exchangeCode(request: Request) {
  const code = new URLSearchParams(await request.text()).get('code') ?? ''
  if (!code.startsWith('stub-')) {
    return Response.json({ error: 'invalid_grant' }, { status: 401 })
  }
  return Response.json({ access_token: code, token_type: 'Bearer' })
}

const readToken = (token: string | null) =>
  token?.replace(/^Bearer /, '').replace(/^stub-/, '') ?? ''

const bearer = (request: Request) =>
  readToken(request.headers.get('authorization'))

const eventpop: Handler = (request, url) => {
  if (url.pathname === '/oauth/token') return exchangeCode(request)
  const key = readToken(url.searchParams.get('access_token'))
  if (!isPersonKey(key)) return notFound()
  const person = people[key]
  if (url.pathname === '/api/public/me') {
    return Response.json({
      user: {
        id: person.id,
        full_name: person.name,
        email: person.email,
        avatar: '/images/garten.jpg',
      },
    })
  }
  if (url.pathname === '/api/public/organizers/1017/tickets') {
    const [firstname, lastname] = person.name.split(' ')
    return Response.json({
      success: true,
      tickets: person.tickets.map((ticket, index) => ({
        id: person.id * 100 + index,
        event_id: ticket.eventId,
        status: 'purchased',
        firstname,
        lastname,
        email: person.email,
        reference_code: `STUB${person.id}${index}`,
        ticket_type: { id: index + 1, name: ticket.type },
      })),
      count: person.tickets.length,
      total: person.tickets.length,
      page: 1,
      per_page: 100,
    })
  }
  return notFound()
}

const anyImage: Handler = () =>
  new Response(
    fs.readFileSync(new URL('../public/images/garten.jpg', import.meta.url)),
    { headers: { 'content-type': 'image/jpeg' } }
  )

/** What a GitHub App uses to find out who is in the "creators" team. */
function gitHubApp(request: Request, url: URL, publicKey: string) {
  const token = bearer(request)
  if (url.pathname.endsWith('/members')) {
    if (token !== 'installation-token') return notFound()
    const page = Number(url.searchParams.get('page') ?? 1)
    const perPage = Number(url.searchParams.get('per_page') ?? 30)
    const members = Object.values<GitHubAccount>(gitHubAccounts)
      .filter(account => account.isCreator)
      .map(({ id, login }) => ({ id, login }))
    return Response.json(members.slice((page - 1) * perPage, page * perPage))
  }
  try {
    jwt.verify(token, publicKey, { algorithms: ['RS256'], issuer: '1' })
  } catch {
    return Response.json({ message: 'Bad credentials' }, { status: 401 })
  }
  return Response.json(
    url.pathname.endsWith('/installation')
      ? { id: 1 }
      : { token: 'installation-token' }
  )
}

export function createServices(options: {
  gitHubAppPublicKey: string
  /** Requests that would have notified someone, kept so tests can read them. */
  outbox: { service: string; body: unknown }[]
}): Record<string, Handler> {
  return {
    'https://www.eventpop.me': eventpop,
    'https://eventpop.me': eventpop,

    'https://github.com': (request, url) =>
      url.pathname === '/login/oauth/access_token'
        ? exchangeCode(request)
        : notFound(),
    'https://api.github.com': (request, url) => {
      if (
        [
          '/orgs/creatorsgarten/installation',
          '/app/installations/1/access_tokens',
          '/orgs/creatorsgarten/teams/creators/members',
        ].includes(url.pathname)
      ) {
        return gitHubApp(request, url, options.gitHubAppPublicKey)
      }
      const key = bearer(request)
      if (url.pathname !== '/user' || !isGitHubAccountKey(key)) {
        return notFound()
      }
      const { id, login } = gitHubAccounts[key]
      return Response.json({ id, login })
    },

    'https://discord.com': (request, url) => {
      if (url.pathname === '/api/v10/oauth2/token') return exchangeCode(request)
      if (url.pathname !== '/api/v10/users/@me') return notFound()
      const key = bearer(request)
      return Response.json({ id: `discord-${key}`, username: `stub-${key}` })
    },

    'https://oauth2.googleapis.com': (request, url) =>
      url.pathname === '/token' ? exchangeCode(request) : notFound(),
    'https://www.googleapis.com': (request, url) => {
      if (url.pathname !== '/oauth2/v1/userinfo') return notFound()
      const key = bearer(request)
      return Response.json({
        id: `google-${key}`,
        email: `${key}@stubs.test`,
        name: `Stub ${key}`,
        verified_email: true,
      })
    },

    // Videos: the index, and the subtitles it refers to.
    'https://creatorsgarten.github.io': (_request, url) =>
      url.pathname === '/videos/videos.json'
        ? Response.json(videoIndex)
        : notFound(),
    'https://raw.githubusercontent.com': (_request, url) =>
      url.pathname.endsWith('/stubconf1/hello-stubs_en.vtt')
        ? new Response(subtitles, { headers: { 'content-type': 'text/vtt' } })
        : new Response('404: Not Found', { status: 404 }),

    // Posters and photos. The server downloads them to make smaller copies.
    'https://assets.creatorsgarten.org': anyImage,
    'https://usercontent.creatorsgarten.org': anyImage,

    // Social posts on event pages.
    'https://grist.creatorsgarten.org': (_request, url) =>
      url.pathname.endsWith('/tables/PR_Facebook/records')
        ? Response.json({ records: socialPosts })
        : notFound(),

    'https://creatorsgarten-inventory.deno.dev': (_request, url) =>
      Response.json(
        url.searchParams.get('tag') === 'STUB1'
          ? [
              {
                id: 'stub-item',
                name: 'Stub microphone',
                description: 'A made-up item.',
                notes: '',
                tags: ['STUB1'],
              },
            ]
          : []
      ),

    'https://oembed.com': () => Response.json([]),

    'https://discord-webhook.stubs.test': async request => {
      options.outbox.push({ service: 'discord', body: await request.json() })
      return new Response(null, { status: 204 })
    },
  }
}

const videoIndex = {
  events: [
    {
      id: 'stubconf1',
      name: 'Stub Conf 1',
      url: 'https://grtn.org/e/stubconf1',
    },
  ],
  videos: [
    {
      event: 'stubconf1',
      slug: 'hello-stubs',
      content: '',
      filePath: 'data/videos/stubconf1/hello-stubs.md',
      imageFilePath: 'data/videos/stubconf1/hello-stubs.jpg',
      data: {
        title: 'Hello, stubs',
        type: 'talk',
        youtube: 'stubvideo01',
        managed: true,
        published: '2025-02-01',
        subtitles: ['en'],
        description: 'A made-up talk.',
        speaker: 'Mali Stub',
        chapters: { '0:00': 'Intro', '1:00': 'Demo' },
      },
    },
  ],
}

const subtitles = `WEBVTT

00:00:00.000 --> 00:00:04.000
Welcome to the talk about stubs.
`

const socialPosts = [
  {
    id: 1,
    fields: {
      post_id: 'stub-post-1',
      story: '',
      status_type: 'added_photos',
      message: 'Stub Conf 1 is open for registration',
      permalink_url: 'https://www.facebook.com/creatorsgarten',
      created_time: 1735689600,
      event: ['stubconf1'],
    },
  },
]
