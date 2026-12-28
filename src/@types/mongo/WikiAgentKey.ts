import type { ObjectId } from 'mongodb'

/**
 * Lets an agent edit the wiki for a person. It starts as a request with a
 * `code`. When someone approves it, `code` is replaced by `user`.
 */
export type WikiAgentKey = {
  /** SHA-256 of the key, in hex. The key itself is never stored. */
  _id: string
  /** Credited in commits, for example `Claude <noreply@anthropic.com>` */
  coAuthor?: string
  /** Only in keys from before `coAuthor`. The last one expires in January 2027. */
  agentName?: string
  createdAt: Date
  expiresAt: Date

  /** Identifies the request to the person who approves it. */
  code?: string

  /** The person who approved it, and on whose behalf the agent edits. */
  user?: ObjectId
  approvedAt?: Date
  lastUsedAt?: Date
}
