import { createPrivateKey, createPublicKey } from 'crypto'
import { Elysia } from 'elysia'
import { exportJWK } from 'jose'
import { ObjectId } from 'mongodb'
import { z } from 'zod'

import { collections } from '$constants/mongo'
import {
  reservedUsernames,
  usernameSchema,
} from '$functions/usernameValidation'
import { JWT_PRIVATE_KEY } from 'astro:env/server'
import { ApiError, httpStatusForApiErrorCode } from './apiError'
import { finalizeAuthentication } from './auth/finalizeAuthentication'

import { authenticateDiscord } from './auth/authenticateDiscord'
import { authenticateEventpopUser } from './auth/authenticateEventpopUser'
import { authenticateGitHub } from './auth/authenticateGitHub'
import { authenticateGoogle } from './auth/authenticateGoogle'
import { getAuthenticatedUser, getUserInfo } from './auth/getAuthenticatedUser'

import { authenticateDeviceAuthorizationSignature } from './auth/authenticateDeviceAuthorizationSignature'
import { mintIdToken } from './auth/mintIdToken'
import {
  auditInputSchema,
  checkOAuthAudit,
  recordOAuthAudit,
} from './auth/oAuthAudit'
import { getDeviceAuthorization } from './deviceAuthorizations/getDeviceAuthorization'
import { saveDeviceAuthorization } from './deviceAuthorizations/saveDeviceAuthorization'
import { getJoinedEvents } from './events/getJoinedEvents'
import { checkAccess } from './gardenGate/checkAccess'
import { createAccessQrCode } from './gardenGate/createAccessQrCode'
import { pullLogs } from './gardenGate/pullLogs'
import { generateSignature } from './signatures/generateSignature'
import { verifySignature } from './signatures/verifySignature'
import { generateCloudinarySignature } from './uploads/generateCloudinarySignature'
import { getProfilePictureUrl } from './users/getProfilePictureUrl'
import { getPublicProfile, getPublicProfiles } from './users/getPublicProfile'
import {
  getEditPermission,
  saveEditedPage,
  saveEditedPageSchema,
} from './wiki/editor'
import { parseInput } from './wikiAgents/parseInput'
import {
  approvalMessage,
  approveRequest,
  cancelAgent,
  getKeyStatus,
  getRequest,
  listAgents,
  requestAccess,
  requestAccessSchema,
} from './wikiAgents/keys'
import {
  getEditPermission as getAgentEditPermission,
  getPage,
  getPageSchema,
  savePage,
  savePageSchema,
  searchPages,
  searchSchema,
} from './wikiAgents/pages'
import {
  checkJoinability,
  createInviteLink,
  createWorkingGroup,
  getWorkingGroupWithDetails,
  joinWorkingGroup,
  workingGroupNameSchema,
} from './workingGroups/workingGroupService'

// Elysia sends a bare `null` return as an empty text/plain body, which Eden
// then reads back as `''`, not `null` -- wrap procedures that legitimately
// return `null` (e.g. "no such working group") with this so the response is
// real JSON `null` instead. The cast is safe: it only affects what Eden
// infers as the client-side type, not the (correct) runtime response.
function nullable<T>(value: T): T {
  return (value === null ? Response.json(null) : value) as T
}

// Translates `ApiError`s thrown deep in service functions (see issue #1995)
// to the matching HTTP status.
export const app = new Elysia()
  .derive(({ headers }) => ({
    authToken: headers.authorization?.replace(/^Bearer /, ''),
  }))
  .error(({ error, status }) => {
    if (error instanceof ApiError) {
      return status(httpStatusForApiErrorCode(error.code), {
        error: error.message,
      })
    }
  })

  .get('/about', () => 'creatorsgarten.org')

  .get(
    '/users/getProfilePictureUrl',
    { query: z.object({ userId: z.string() }) },
    ({ query }) => getProfilePictureUrl(query.userId)
  )

  .get(
    '/users/getPublicProfile',
    {
      query: z
        .object({
          userId: z.string().optional(),
          username: z.string().optional(),
        })
        .refine(data => data.userId || data.username, {
          message: 'Either userId or username must be provided',
        }),
    },
    ({ query }) => getPublicProfile(query)
  )

  .get(
    '/users/getPublicProfiles',
    { query: z.object({ userIds: z.array(z.string()) }) },
    ({ query }) => getPublicProfiles(query.userIds)
  )

  .get('/auth/getAuthenticatedUser', async ({ authToken }) =>
    nullable(await getAuthenticatedUser(authToken))
  )

  // For apps that use Authgarten, through /auth/userinfo
  .get('/auth/getUserInfo', async ({ authToken }) =>
    nullable(await getUserInfo(authToken))
  )

  .get(
    '/auth/checkOAuthAudit',
    { query: auditInputSchema },
    ({ authToken, query }) => checkOAuthAudit(authToken, query)
  )

  .post(
    '/auth/recordOAuthAudit',
    { body: auditInputSchema },
    ({ authToken, body }) => recordOAuthAudit(authToken, body)
  )

  .post(
    '/auth/mintIdToken',
    {
      body: z.object({
        audience: z.string(),
        nonce: z.string().optional(),
        scopes: z.array(z.string()),
      }),
    },
    async ({ authToken, body, status }) => {
      const user = await getAuthenticatedUser(authToken)
      if (!user) {
        throw status(401, { error: 'User is not authenticated' })
      }
      return mintIdToken(user, body.audience, body.nonce, body.scopes)
    }
  )

  .post(
    '/auth/signInWithEventpopAuthorizationCode',
    { body: z.object({ code: z.string() }) },
    ({ body }) => authenticateEventpopUser(body.code)
  )

  .post(
    '/auth/signInWithDeviceAuthorizationSignature',
    { body: z.object({ deviceId: z.string(), signature: z.string() }) },
    ({ body }) =>
      authenticateDeviceAuthorizationSignature(body.deviceId, body.signature)
  )

  .post(
    '/auth/linkGitHubAccount',
    { body: z.object({ code: z.string() }) },
    ({ authToken, body }) => authenticateGitHub(body.code, authToken)
  )

  .post(
    '/auth/linkDiscordAccount',
    { body: z.object({ code: z.string() }) },
    ({ authToken, body }) => authenticateDiscord(body.code, authToken)
  )

  .post(
    '/auth/linkGoogleAccount',
    { body: z.object({ code: z.string() }) },
    ({ authToken, body }) => authenticateGoogle(body.code, authToken)
  )

  .get('/auth/getPublicKeys', async () => {
    const privateKeyObj = createPrivateKey(
      JWT_PRIVATE_KEY!.replaceAll(/\\n/g, '\n')
    )
    const publicKeyObj = createPublicKey(privateKeyObj)
    return [{ ...(await exportJWK(publicKeyObj)), kid: 'riffy1' }]
  })

  .get(
    '/auth/checkUsernameAvailability',
    { query: z.object({ username: usernameSchema }) },
    async ({ query }) => {
      const { username } = query

      if (reservedUsernames.includes(username.toLowerCase())) {
        return { available: false, message: 'This username is reserved' }
      }

      const existingUser = await collections.users.findOne({
        username: username.toLowerCase(),
      })

      if (existingUser) {
        return { available: false, message: 'This username is already taken' }
      }

      return { available: true }
    }
  )

  .post(
    '/auth/reserveUsername',
    { body: z.object({ username: usernameSchema }) },
    async ({ authToken, body, status }) => {
      const user = await getAuthenticatedUser(authToken)
      if (!user) {
        throw status(401, {
          error: 'You must be logged in to reserve a username',
        })
      }

      if (!user.connections.github) {
        throw status(403, {
          error:
            'You must connect your GitHub account before reserving a username',
        })
      }

      const { username } = body
      const lowercaseUsername = username.toLowerCase()

      if (reservedUsernames.includes(lowercaseUsername)) {
        throw status(400, { error: 'This username is reserved' })
      }

      const existingUser = await collections.users.findOne({
        username: lowercaseUsername,
      })

      if (existingUser) {
        throw status(409, { error: 'This username is already taken' })
      }

      const result = await collections.users.updateOne(
        { _id: new ObjectId(user.sub) },
        { $set: { username: lowercaseUsername } }
      )

      if (result.modifiedCount === 0) {
        throw status(500, { error: 'Failed to update username' })
      }

      return finalizeAuthentication(user.uid)
    }
  )

  .get('/events/getJoinedEvents', async ({ authToken }) => {
    const user = await getAuthenticatedUser(authToken)
    return getJoinedEvents(user)
  })

  .post(
    '/signatures/createSignature',
    { body: z.object({ message: z.string() }) },
    async ({ authToken, body, status }) => {
      const user = await getAuthenticatedUser(authToken)
      if (!user) {
        throw status(401, { error: 'User is not authenticated' })
      }
      return generateSignature(user, body.message)
    }
  )

  .get(
    '/signatures/verifySignature',
    { query: z.object({ signature: z.string() }) },
    ({ query }) => verifySignature(query.signature)
  )

  .get('/uploads/getCloudinaryParameters', async ({ authToken, status }) => {
    const user = await getAuthenticatedUser(authToken)
    if (!user) {
      throw status(401, { error: 'User is not authenticated' })
    }
    const params = {
      public_id_prefix: user.sub,
      asset_folder: user.sub,
      use_filename: 'true',
      use_filename_as_display_name: 'true',
      overwrite: 'false',
      metadata: `owner=${user.sub}`,
      colors: 'true',
      faces: 'true',
      quality_analysis: 'true',
      media_metadata: 'true',
      phash: 'true',
      detection: 'captioning',
      allowed_formats: 'webp,png,svg',
    }
    const cloudName = 'creatorsgarten'
    const url = `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`
    const apiKey = '537643412116516'
    const formData = generateCloudinarySignature(params, {
      cloudName,
      apiKey,
      apiSecret: process.env.CLOUDINARY_API_SECRET!,
    })
    return { url, formData }
  })

  .post(
    '/deviceAuthorizations/saveDeviceAuthorization',
    { body: z.object({ deviceId: z.string(), signature: z.string() }) },
    async ({ authToken, body }) => {
      const user = await getAuthenticatedUser(authToken)
      return saveDeviceAuthorization(user, body.deviceId, body.signature)
    }
  )

  .get(
    '/deviceAuthorizations/getDeviceAuthorization',
    { query: z.object({ deviceIdBasis: z.string() }) },
    ({ query }) => getDeviceAuthorization(query.deviceIdBasis)
  )

  .post('/gardenGate/createAccessQrCode', async ({ authToken }) => {
    const user = await getAuthenticatedUser(authToken)
    return createAccessQrCode(user)
  })

  .get('/gardenGate/checkAccess', async ({ authToken }) => {
    const user = await getAuthenticatedUser(authToken)
    return checkAccess(user)
  })

  .get('/gardenGate/pullLogs', async ({ authToken }) => {
    await getAuthenticatedUser(authToken)
    return pullLogs()
  })

  .get(
    '/workingGroups/getWorkingGroup',
    { query: z.object({ name: workingGroupNameSchema }) },
    async ({ authToken, query }) => {
      const user = await getAuthenticatedUser(authToken)
      return nullable(await getWorkingGroupWithDetails(query.name, user))
    }
  )

  .post(
    '/workingGroups/create',
    { body: z.object({ name: workingGroupNameSchema }) },
    async ({ authToken, body, status }) => {
      const user = await getAuthenticatedUser(authToken)
      if (!user) {
        throw status(401, {
          error: 'You must be logged in to create a working group',
        })
      }

      await createWorkingGroup(body.name, user)

      return nullable(await getWorkingGroupWithDetails(body.name, user))
    }
  )

  .post(
    '/workingGroups/createInviteLink',
    { body: z.object({ name: workingGroupNameSchema }) },
    async ({ authToken, body, status }) => {
      const user = await getAuthenticatedUser(authToken)
      if (!user) {
        throw status(401, {
          error: 'You must be logged in to create an invite link',
        })
      }

      const result = await createInviteLink(body.name, user)

      return {
        key: result.key,
        enabled: result.enabled,
        createdAt: result.createdAt.toISOString(),
      }
    }
  )

  .get(
    '/workingGroups/checkJoinability',
    { query: z.object({ inviteKey: z.string() }) },
    async ({ authToken, query }) => {
      const user = await getAuthenticatedUser(authToken)
      // User can be null/undefined - service will handle authentication requirement
      return checkJoinability(query.inviteKey, user)
    }
  )

  .post(
    '/workingGroups/joinWithInviteKey',
    { body: z.object({ inviteKey: z.string() }) },
    async ({ authToken, body, status }) => {
      const user = await getAuthenticatedUser(authToken)
      if (!user) {
        throw status(401, {
          error: 'You must be logged in to join a working group',
        })
      }
      return joinWorkingGroup(body.inviteKey, user)
    }
  )

  .get(
    '/wiki/getEditPermission',
    { query: z.object({ pageRef: z.string() }) },
    ({ authToken, query }) => getEditPermission(authToken, query.pageRef)
  )

  .post(
    '/wiki/savePage',
    { body: saveEditedPageSchema },
    ({ authToken, body }) => saveEditedPage(authToken, body)
  )

  // For the person whose agents they are
  .get(
    '/wikiAgents/getRequest',
    { query: z.object({ code: z.string() }) },
    async ({ authToken, query }) => {
      const user = await getAuthenticatedUser(authToken)
      const request = await getRequest(user, query.code)
      const { signature } = generateSignature(
        user!,
        approvalMessage(query.code)
      )
      return { ...request, signature }
    }
  )

  .post(
    '/wikiAgents/approveRequest',
    { body: z.object({ code: z.string(), signature: z.string() }) },
    async ({ authToken, body }) => {
      const user = await getAuthenticatedUser(authToken)
      await approveRequest(user, body.code, body.signature)
      return { approved: true }
    }
  )

  .get('/wikiAgents/listAgents', async ({ authToken }) =>
    listAgents(await getAuthenticatedUser(authToken))
  )

  .post(
    '/wikiAgents/cancelAgent',
    { body: z.object({ id: z.string() }) },
    async ({ authToken, body }) => {
      await cancelAgent(await getAuthenticatedUser(authToken), body.id)
      return { cancelled: true }
    }
  )

  // For the agents, through public/contentsgarten.py. Here, the token is the
  // agent's key. In production, Elysia does not say what is wrong with invalid
  // input, so these use `parseInput` to tell the agent.
  .post('/wikiAgents/requestAccess', ({ body }) =>
    requestAccess(parseInput(requestAccessSchema, body))
  )

  .get('/wikiAgents/getKeyStatus', ({ authToken }) => getKeyStatus(authToken))

  .get('/wikiAgents/getEditPermission', ({ authToken }) =>
    getAgentEditPermission(authToken)
  )

  .get('/wikiAgents/getPage', ({ query }) =>
    getPage(parseInput(getPageSchema, query).pageRef)
  )

  .post('/wikiAgents/searchPages', ({ body }) =>
    searchPages(parseInput(searchSchema, body))
  )

  .post('/wikiAgents/savePage', ({ authToken, body }) =>
    savePage(authToken, parseInput(savePageSchema, body))
  )

export type App = typeof app
