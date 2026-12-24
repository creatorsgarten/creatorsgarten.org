import type { z } from 'zod'
import { ApiError } from '../apiError'

/** Like `schema.parse`, but answers with a message that an agent can act on. */
export function parseInput<T extends z.ZodType>(
  schema: T,
  input: unknown
): z.output<T> {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  const [{ path, message }] = result.error.issues
  throw new ApiError({
    code: 'BAD_REQUEST',
    message: path.length > 0 ? `${path.join('.')}: ${message}` : message,
  })
}
