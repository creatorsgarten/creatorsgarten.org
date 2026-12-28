import type { APIRequestContext } from '@playwright/test'
import type { PersonKey } from '../stubs/people.ts'

/**
 * Signs in through the site's real callback page. `request` and `page.request`
 * both work; the second one shares its cookies with the page.
 */
export async function signInAs(request: APIRequestContext, person: PersonKey) {
  const response = await request.get(`/__stubs/sign-in?as=${person}`)
  const body = await response.text()
  if (!body.includes('Authenticated!')) {
    throw new Error(`Unable to sign in as ${person}: ${body}`)
  }
}

/** Connects an account in the profile page, through the stub provider page. */
export async function connectAccount(
  request: APIRequestContext,
  provider: 'github' | 'discord' | 'google',
  account: string
) {
  const page = await (await request.get(`/auth/connect/${provider}`)).text()
  const link = page.match(
    new RegExp(`href="([^"]*code=stub-${account}&[^"]*)"`)
  )
  if (!link) throw new Error(`No ${provider} account "${account}" on: ${page}`)
  const body = await (
    await request.get(link[1].replaceAll('&#38;', '&'))
  ).text()
  if (!body.includes('Authenticated!')) {
    throw new Error(`Unable to connect ${provider}: ${body}`)
  }
}

/** A page name no other test uses, so tests can run at the same time. */
export const newPageRef = () =>
  `Test/Page${Math.random().toString(36).slice(2, 10)}`

/** Opens the editor of a page and returns the revision that it is based on. */
export async function readRevision(
  request: APIRequestContext,
  pageRef: string
) {
  const html = await (await request.get(`/wiki/${pageRef}/editor`)).text()
  return html.match(/name="revision" value="([^"]*)"/)?.[1] ?? ''
}

export const savePage = (
  request: APIRequestContext,
  pageRef: string,
  content: string,
  revision: string
) =>
  request.post(`/wiki/${pageRef}/editor`, {
    form: { pageRef, content, revision },
    maxRedirects: 0,
  })
