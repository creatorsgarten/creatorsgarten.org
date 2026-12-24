/**
 * Serves `/__stubs` next to the site, and turns the site's redirects to a
 * sign-in provider into redirects to a stub page that plays that provider.
 */
import type { AstroInlineConfig } from 'astro'
import CSRF from 'csrf'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { gitHubAccounts, isPersonKey, people } from './people.ts'

type VitePlugin = Extract<
  NonNullable<NonNullable<AstroInlineConfig['vite']>['plugins']>[number],
  { name: string }
>

const providers: Record<string, { name: string; accounts: string[] }> = {
  'https://www.eventpop.me/oauth/authorize': {
    name: 'eventpop',
    accounts: Object.keys(people),
  },
  'https://github.com/login/oauth/authorize': {
    name: 'github',
    accounts: Object.keys(gitHubAccounts),
  },
  'https://discord.com/api/oauth2/authorize': {
    name: 'discord',
    accounts: Object.keys(people),
  },
  'https://accounts.google.com/o/oauth2/v2/auth': {
    name: 'google',
    accounts: Object.keys(people),
  },
}

export function stubsPlugin(options: {
  csrfSecret: string
  outbox: unknown[]
  commitToWiki: (pageRef: string, content: string) => void
  wikiCommits: { path: string; message: string }[]
}): VitePlugin {
  const callback = (account: string, state: string) =>
    `/auth/callback?${new URLSearchParams({ code: `stub-${account}`, state })}`

  /** Signs in through the site's own callback, as Eventpop would. */
  const signInUrl = (person: string, dest: string) => {
    const token = new CSRF().create(options.csrfSecret)
    return callback(person, `new!${dest}!eventpop-${token}`)
  }

  const routes: Record<
    string,
    (url: URL, req: IncomingMessage, res: ServerResponse) => unknown
  > = {
    '/__stubs': (_url, _req, res) => sendPage(res, indexPage),

    '/__stubs/sign-in': (url, _req, res) => {
      const person = url.searchParams.get('as') ?? ''
      if (!isPersonKey(person)) {
        return send(res, 400, `Use ?as= one of: ${Object.keys(people)}`)
      }
      redirect(res, signInUrl(person, url.searchParams.get('dest') || '/'))
    },

    '/__stubs/authorize': (url, _req, res) => {
      const provider = Object.values(providers).find(
        ({ name }) => name === url.searchParams.get('provider')
      )
      if (!provider) return send(res, 400, 'Unknown provider')
      const state = url.searchParams.get('state') ?? ''
      sendPage(
        res,
        `<h1>Stub ${provider.name}</h1>
        <p>This page stands in for the real ${provider.name} sign-in.</p>
        <ul>${provider.accounts
          .map(
            account =>
              `<li><a href="${escape(callback(account, state))}">Continue as ${account}</a></li>`
          )
          .join('')}</ul>`
      )
    },

    '/__stubs/outbox': (_url, _req, res) =>
      send(res, 200, JSON.stringify(options.outbox), 'application/json'),

    '/__stubs/wiki-history': (url, _req, res) => {
      const path = `wiki/${url.searchParams.get('pageRef')}.md`
      const messages = options.wikiCommits
        .filter(commit => commit.path === path)
        .map(commit => commit.message)
      send(res, 200, JSON.stringify(messages), 'application/json')
    },

    '/__stubs/wiki-commit': async (url, req, res) => {
      const pageRef = url.searchParams.get('pageRef')
      if (req.method !== 'POST' || !pageRef) {
        return send(res, 400, 'POST the new content with ?pageRef=')
      }
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      options.commitToWiki(pageRef, Buffer.concat(chunks).toString())
      send(res, 200, 'ok')
    },
  }

  return {
    name: 'creatorsgarten-stubs',
    enforce: 'pre',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const route = routes[url.pathname]
        if (route) {
          Promise.resolve(route(url, req, res)).catch(next)
          return
        }
        rewriteRedirects(res)
        next()
      })
    },
  }
}

function rewriteRedirects(res: ServerResponse) {
  const rewrite = (location: unknown) => {
    const [base, query] = String(location).split('?')
    const provider = providers[base]
    if (!provider) return location
    const state = new URLSearchParams(query).get('state') ?? ''
    return `/__stubs/authorize?${new URLSearchParams({ provider: provider.name, state })}`
  }
  const writeHead = res.writeHead
  res.writeHead = function (this: ServerResponse, ...args: any[]) {
    const headers = args.at(-1)
    if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'location') {
          headers[key] = rewrite(headers[key])
        }
      }
    }
    const location = this.getHeader('location')
    if (location) this.setHeader('location', String(rewrite(location)))
    return writeHead.apply(this, args as Parameters<typeof writeHead>)
  } as typeof writeHead
}

const indexPage = `<h1>Creatorsgarten stubs</h1>
<p>This site runs on made-up data. Nothing here reaches production.</p>
<h2>Sign in as</h2>
<ul>${Object.entries(people)
  .map(
    ([key, person]) =>
      `<li><a href="/__stubs/sign-in?as=${key}">${person.name}</a>: ${person.about}</li>`
  )
  .join('')}</ul>
<h2>Look around</h2>
<ul>
<li><a href="/">Home</a></li>
<li><a href="/wiki/Special/AllPages">All wiki pages</a></li>
<li><a href="/__stubs/outbox">Notifications that would have been sent</a></li>
</ul>`

const escape = (text: string) =>
  text.replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`)

function redirect(res: ServerResponse, location: string) {
  res.writeHead(302, { location }).end()
}

function send(
  res: ServerResponse,
  status: number,
  body: string,
  contentType = 'text/plain'
) {
  res
    .writeHead(status, { 'content-type': `${contentType}; charset=utf-8` })
    .end(body)
}

function sendPage(res: ServerResponse, body: string) {
  const html = `<!doctype html><meta name="viewport" content="width=device-width"><title>Stubs</title><style>body{font:16px/1.6 system-ui;max-width:40rem;margin:2rem auto;padding:0 1rem}</style>${body}`
  send(res, 200, html, 'text/html')
}
