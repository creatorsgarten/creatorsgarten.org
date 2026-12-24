import { expect, test, type APIRequestContext } from '@playwright/test'
import { signInAs } from '../helpers.ts'

/** Signs in to an app with Authgarten, and returns the token the app gets. */
async function getAppToken(request: APIRequestContext, clientId: string) {
  const response = await request.post('/auth/authorize', {
    params: {
      client_id: clientId,
      redirect_uri: 'https://app.example.com/callback',
      scope: 'openid email',
    },
    maxRedirects: 0,
  })
  const token = new URL(response.headers().location).searchParams.get(
    'id_token'
  )
  if (!token) throw new Error('No token for the app')
  return token
}

async function getLoginToken(request: APIRequestContext) {
  const { cookies } = await request.storageState()
  return cookies.find(cookie => cookie.name === 'authgarten')!.value
}

const withToken = (token: string) => ({
  headers: { authorization: `Bearer ${token}` },
})

const needLogin = [
  ['auth/mintIdToken', { audience: 'https://app.example.com', scopes: [] }],
  ['auth/reserveUsername', { username: 'someone' }],
  ['signatures/createSignature', { message: 'Hello' }],
  [
    'deviceAuthorizations/saveDeviceAuthorization',
    { deviceId: 'test-device', signature: 'test' },
  ],
  ['gardenGate/createAccessQrCode', {}],
  ['workingGroups/create', { name: 'token-test' }],
] as const

for (const clientId of [
  'https://app.example.com',
  'https://creatorsgarten.org',
]) {
  test(`a token for the app ${clientId} is for user info`, async ({
    playwright,
    baseURL,
    request,
  }) => {
    await signInAs(request, 'mali')
    const token = await getAppToken(request, clientId)

    const app = await playwright.request.newContext({ baseURL })
    const userInfo = await app.get('/auth/userinfo', withToken(token))
    expect(await userInfo.json()).toMatchObject({
      aud: clientId,
      name: 'Mali Stub',
      email: expect.any(String),
      connections: { github: expect.anything() },
    })

    const user = await app.get(
      '/api/backend/auth/getAuthenticatedUser',
      withToken(token)
    )
    expect(await user.json()).toBeNull()
    for (const [path, data] of needLogin) {
      const response = await app.post(`/api/backend/${path}`, {
        ...withToken(token),
        data,
      })
      expect(response.status(), path).toBe(401)
    }
    const dashboard = await app.get('/dashboard', {
      headers: { cookie: `authgarten=${token}` },
      maxRedirects: 0,
    })
    expect(dashboard.status()).toBe(302)
    await app.dispose()
  })
}

test('a login token is for this site', async ({ request }) => {
  await signInAs(request, 'mali')
  const login = withToken(await getLoginToken(request))
  const user = await request.get(
    '/api/backend/auth/getAuthenticatedUser',
    login
  )
  expect(await user.json()).toMatchObject({
    name: 'Mali Stub',
    uid: expect.any(Number),
  })
  const signature = await request.post(
    '/api/backend/signatures/createSignature',
    { ...login, data: { message: 'Hello' } }
  )
  expect(signature.status()).toBe(200)
  const userInfo = await request.get('/auth/userinfo', login)
  expect(await userInfo.json()).toEqual(await user.json())
})

test('a new login comes from an authorized device', async ({ request }) => {
  await signInAs(request, 'mali')
  const deviceId = `device-${Math.random()}`
  const { signature } = await (
    await request.post('/api/backend/signatures/createSignature', {
      ...withToken(await getLoginToken(request)),
      data: { message: `mobileAuthorize:${deviceId}` },
    })
  ).json()
  const response = await request.post(
    '/api/backend/auth/signInWithDeviceAuthorizationSignature',
    { data: { deviceId, signature } }
  )
  const { idToken } = await response.json()
  const user = await request.get(
    '/api/backend/auth/getAuthenticatedUser',
    withToken(idToken)
  )
  expect(await user.json()).toMatchObject({ name: 'Mali Stub' })
})

test('user info without a token is empty', async ({ request }) => {
  const response = await request.get('/auth/userinfo')
  expect(response.status()).toBe(200)
  expect(await response.json()).toBeNull()
})
