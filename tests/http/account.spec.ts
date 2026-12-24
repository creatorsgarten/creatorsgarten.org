import { expect, test } from '@playwright/test'
import { connectAccount, signInAs } from '../helpers.ts'

test('the dashboard sends visitors away', async ({ request }) => {
  const response = await request.get('/dashboard', { maxRedirects: 0 })
  expect(response.status()).toBe(302)
  expect(response.headers().location).toBe('/')
})

test('sign-in goes to Eventpop with a state to come back with', async ({
  request,
}) => {
  const response = await request.get('/auth/login?dest=/dashboard/tickets', {
    maxRedirects: 0,
  })
  const location = new URL(response.headers().location, 'http://localhost')
  expect(location.searchParams.get('provider')).toBe('eventpop')
  expect(location.searchParams.get('state')).toContain('!/dashboard/tickets!')
})

test('sign-in refuses a state that this site did not make', async ({
  request,
}) => {
  const state = 'new!/!eventpop-forged'
  const response = await request.get('/auth/callback', {
    params: { code: 'stub-mali', state },
  })
  expect(await response.text()).toContain('csrf-verification-fail')
})

test('the dashboard shows who is signed in', async ({ request }) => {
  await signInAs(request, 'mali')
  const html = await (await request.get('/dashboard')).text()
  expect(html).toContain('Mali Stub')
  expect(html).toContain('Garden Zero')
})

test('someone without the role does not see Garden Zero', async ({
  request,
}) => {
  await signInAs(request, 'nok')
  const html = await (await request.get('/dashboard')).text()
  expect(html).toContain('Nok Stub')
  expect(html).not.toContain('Garden Zero')
})

test('tickets come from Eventpop', async ({ request }) => {
  await signInAs(request, 'nok')
  const html = await (await request.get('/dashboard/tickets')).text()
  expect(html).toContain('https://www.eventpop.me/tickets/10200')
})

test('signing out ends the session', async ({ request }) => {
  await signInAs(request, 'mali')
  await request.get('/auth/logout')
  const response = await request.get('/dashboard', { maxRedirects: 0 })
  expect(response.status()).toBe(302)
})

// One test, because Ton's account keeps what each step adds to it.
test('a new user connects GitHub, then picks a username', async ({
  request,
}) => {
  await signInAs(request, 'ton')

  const reserve = (username: string) =>
    request.post('/dashboard/profile', {
      form: { username },
      maxRedirects: 0,
    })
  expect(await (await reserve('ton')).text()).toContain(
    'You must connect your GitHub account'
  )

  await connectAccount(request, 'github', 'spare')
  expect(await (await request.get('/dashboard/profile')).text()).toContain(
    'stub-spare'
  )

  expect(await (await reserve('mali')).text()).toContain('already taken')
  const response = await reserve('ton')
  expect(response.status()).toBe(302)
  expect(response.headers().location).toBe('/dashboard/profile?success=true')
})
