/**
 * Keys that let agents edit the wiki on behalf of a person.
 *
 * 1. The agent makes a random key, and sends only its hash to ask for access.
 * 2. It shows the person a link with the code that this returns.
 * 3. The person signs in and approves the code. From then on, the key works.
 *
 * The code is safe to show to anyone: without the key, it is of no use. A key
 * is not a sign-in token. Only the endpoints that call `authenticateAgent`
 * accept it, so it cannot do anything but work on the wiki.
 */
import { collections } from '$constants/mongo'
import type { AuthenticatedUser } from '$types/AuthenticatedUser'
import type { WikiAgentKey } from '$types/mongo/WikiAgentKey'
import { createHash, randomInt } from 'crypto'
import { ObjectId } from 'mongodb'
import { z } from 'zod'
import { ApiError } from '../apiError'
import { toAuthenticatedUser } from '../auth/finalizeAuthentication'
import { generateMessageHash } from '../signatures/generateSignature'
import { verifySignature } from '../signatures/verifySignature'

const REQUEST_LIFETIME = 15 * 60e3
const KEY_LIFETIME = 14 * 24 * 60 * 60e3

/** No characters that look alike. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export const requestAccessSchema = z.object({
  keyHash: z.string().regex(/^[0-9a-f]{64}$/, 'Must be a SHA-256 hash in hex'),
  // Goes into commit messages as it is. The wiki has the same rules.
  coAuthor: z
    .string('Send a `coAuthor`. Your contentsgarten.py may be an old copy')
    .trim()
    .max(120)
    .regex(
      /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._()/+-]* <[\w.+-]+@[\w-]+(\.[\w-]+)+>$/u,
      'The co-author must look like: Claude <noreply@anthropic.com>'
    )
    .refine(
      coAuthor => !/github\.com>$/i.test(coAuthor),
      'The co-author must not have a GitHub address, because those credit a person'
    ),
})

export async function requestAccess(
  input: z.infer<typeof requestAccessSchema>
) {
  const now = Date.now()
  await collections.wikiAgentKeys.deleteMany({
    expiresAt: { $lt: new Date(now) },
  })
  if (await collections.wikiAgentKeys.findOne({ _id: input.keyHash })) {
    throw new ApiError({ code: 'CONFLICT', message: 'Make a new key' })
  }
  const code = Array.from(
    { length: 6 },
    () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  ).join('')
  const expiresAt = new Date(now + REQUEST_LIFETIME)
  await collections.wikiAgentKeys.insertOne({
    _id: input.keyHash,
    coAuthor: input.coAuthor,
    code,
    createdAt: new Date(now),
    expiresAt,
  })
  return {
    code,
    path: `/dashboard/agents/approve?code=${code}`,
    expiresAt: expiresAt.toISOString(),
  }
}

/** Older keys only have a name, so add the address that belongs to it. */
const getCoAuthor = ({ coAuthor, agentName }: WikiAgentKey) =>
  coAuthor ??
  `${agentName} <noreply@${agentName === 'Claude' ? 'anthropic.com' : 'creatorsgarten.org'}>`

const findRequest = (code: string) => ({
  code,
  expiresAt: { $gt: new Date() },
})

const noSuchRequest = () =>
  new ApiError({
    code: 'NOT_FOUND',
    message: 'This code has expired or was already used',
  })

/** What the person must sign to approve a code. */
export const approvalMessage = (code: string) => `approveWikiAgent:${code}`

export async function getRequest(user: AuthenticatedUser | null, code: string) {
  requireSession(user)
  const request = await collections.wikiAgentKeys.findOne(findRequest(code))
  if (!request) throw noSuchRequest()
  return {
    coAuthor: getCoAuthor(request),
    createdAt: request.createdAt.toISOString(),
  }
}

/**
 * @param signature Signature of `approvalMessage(code)`. Only our own page can
 *  get one for this person, so another site cannot submit the form for them.
 */
export async function approveRequest(
  user: AuthenticatedUser | null,
  code: string,
  signature: string
) {
  requireSession(user)
  if (!user.connections.github) {
    throw new ApiError({
      code: 'FORBIDDEN',
      message: 'Connect your GitHub account first',
    })
  }

  const signed = await verifySignature(signature)
  if (
    !signed.verified ||
    signed.userId !== user.sub ||
    signed.messageHash !== generateMessageHash(approvalMessage(code)) ||
    Date.parse(signed.timestamp) < Date.now() - REQUEST_LIFETIME
  ) {
    throw new ApiError({
      code: 'FORBIDDEN',
      message: 'This form is out of date. Open the link again',
    })
  }

  const now = Date.now()
  const { matchedCount } = await collections.wikiAgentKeys.updateOne(
    findRequest(code),
    {
      $set: {
        user: new ObjectId(user.sub),
        approvedAt: new Date(now),
        expiresAt: new Date(now + KEY_LIFETIME),
      },
      $unset: { code: '' },
    }
  )
  if (matchedCount === 0) throw noSuchRequest()
}

export async function listAgents(user: AuthenticatedUser | null) {
  requireSession(user)
  const keys = await collections.wikiAgentKeys
    .find({ user: new ObjectId(user.sub), expiresAt: { $gt: new Date() } })
    .sort({ approvedAt: -1 })
    .toArray()
  return keys.map(key => ({
    id: key._id,
    coAuthor: getCoAuthor(key),
    approvedAt: key.approvedAt!.toISOString(),
    expiresAt: key.expiresAt.toISOString(),
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
  }))
}

export async function cancelAgent(user: AuthenticatedUser | null, id: string) {
  requireSession(user)
  await collections.wikiAgentKeys.deleteOne({
    _id: id,
    user: new ObjectId(user.sub),
  })
}

/** Tells an agent where its key stands. */
export async function getKeyStatus(key: string | undefined) {
  const found = await findKey(key)
  if (!found) return { status: 'unknown' as const }
  const expiresAt = found.expiresAt.toISOString()
  return found.user
    ? { status: 'approved' as const, expiresAt }
    : { status: 'pending' as const, expiresAt }
}

/** Resolves a key to the agent, and the person it works for. */
export async function authenticateAgent(key: string | undefined) {
  const found = await findKey(key)
  const userDoc =
    found?.user && (await collections.users.findOne({ _id: found.user }))
  if (!found || !userDoc) {
    throw new ApiError({
      code: 'UNAUTHORIZED',
      message: 'This key is not approved, has expired, or was cancelled',
    })
  }
  await collections.wikiAgentKeys.updateOne(
    { _id: found._id },
    { $set: { lastUsedAt: new Date() } }
  )
  return { coAuthor: getCoAuthor(found), user: toAuthenticatedUser(userDoc) }
}

async function findKey(key: string | undefined): Promise<WikiAgentKey | null> {
  if (!key) return null
  return collections.wikiAgentKeys.findOne({
    _id: createHash('sha256').update(key).digest('hex'),
    expiresAt: { $gt: new Date() },
  })
}

/**
 * Requires someone who is signed in to this site. ID tokens that we give to
 * other sites are signed with the same key but have no `uid`. They must not be
 * enough to let an agent in.
 */
function requireSession(
  user: AuthenticatedUser | null
): asserts user is AuthenticatedUser {
  if (!user?.uid) {
    throw new ApiError({ code: 'UNAUTHORIZED', message: 'Sign in first' })
  }
}
