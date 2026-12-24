/**
 * An in-memory stand-in for MongoDB. It speaks enough of the wire protocol for
 * the real `mongodb` driver to connect, so no application code has to change.
 *
 * It supports the commands and operators this site uses. Anything else fails
 * with an error that names what is missing, instead of returning wrong data.
 */
import { BSON, ObjectId } from 'mongodb'
import net, { type AddressInfo } from 'node:net'

type Doc = Record<string, any>

const OP_REPLY = 1
const OP_QUERY = 2004
const OP_MSG = 2013
const MORE_TO_COME = 2

export type Collections = Map<string, Doc[]>

export async function startMongoStub(seed: Record<string, Doc[]> = {}) {
  const collections: Collections = new Map(Object.entries(seed))
  const server = net.createServer(socket => {
    let pending: Buffer = Buffer.alloc(0)
    socket.on('error', () => socket.destroy())
    socket.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk])
      while (pending.length >= 4 && pending.length >= pending.readInt32LE(0)) {
        const length = pending.readInt32LE(0)
        const reply = handleMessage(collections, pending.subarray(0, length))
        pending = pending.subarray(length)
        if (reply) socket.write(reply)
      }
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `mongodb://127.0.0.1:${port}`,
    collections,
    close: () => server.close(),
  }
}

// --- Wire protocol -----------------------------------------------------------

function handleMessage(collections: Collections, message: Buffer) {
  const requestId = message.readInt32LE(4)
  const opCode = message.readInt32LE(12)

  // The driver sends its first `hello` in the older OP_QUERY format.
  if (opCode === OP_QUERY) {
    const nameEnd = message.indexOf(0, 20)
    const command = BSON.deserialize(message.subarray(nameEnd + 9))
    const header = Buffer.alloc(20)
    header.writeInt32LE(8, 0) // response flags: AwaitCapable
    header.writeInt32LE(1, 16) // number of documents
    const body = BSON.serialize(runCommand(collections, command))
    return frame(OP_REPLY, requestId, [header, body])
  }

  if (opCode === OP_MSG) {
    const flags = message.readUInt32LE(16)
    const command = parseSections(message.subarray(20))
    const reply = runCommand(collections, command)
    if (flags & MORE_TO_COME) return undefined
    return frame(OP_MSG, requestId, [Buffer.alloc(5), BSON.serialize(reply)])
  }

  throw new Error(`[mongo stub] Unsupported opcode ${opCode}`)
}

function parseSections(sections: Buffer): Doc {
  const command: Doc = {}
  let offset = 0
  while (offset < sections.length) {
    const kind = sections[offset++]
    const size = sections.readInt32LE(offset)
    const section = sections.subarray(offset, offset + size)
    if (kind === 0) {
      Object.assign(command, BSON.deserialize(section))
    } else {
      // A document sequence: the field name, then the documents one by one.
      const nameEnd = section.indexOf(0, 4)
      const docs: Doc[] = []
      let docOffset = nameEnd + 1
      while (docOffset < size) {
        const docSize = section.readInt32LE(docOffset)
        docs.push(
          BSON.deserialize(section.subarray(docOffset, docOffset + docSize))
        )
        docOffset += docSize
      }
      command[section.toString('utf8', 4, nameEnd)] = docs
    }
    offset += size
  }
  return command
}

function frame(opCode: number, responseTo: number, parts: Uint8Array[]) {
  const body = Buffer.concat(parts)
  const header = Buffer.alloc(16)
  header.writeInt32LE(body.length + 16, 0)
  header.writeInt32LE(responseTo, 8)
  header.writeInt32LE(opCode, 12)
  return Buffer.concat([header, body])
}

// --- Commands ----------------------------------------------------------------

function runCommand(collections: Collections, command: Doc): Doc {
  const name = Object.keys(command)[0]
  try {
    const run = commands[name]
    if (!run) throw new Error(`Command "${name}" is not supported`)
    return { ...run(command, collections), ok: 1 }
  } catch (error) {
    const errmsg = `[mongo stub] ${(error as Error).message}. Add it in stubs/mongo.ts.`
    console.error(errmsg)
    return { ok: 0, errmsg, code: 59, codeName: 'CommandNotFound' }
  }
}

const hello = () => ({
  helloOk: true,
  ismaster: true,
  isWritablePrimary: true,
  maxBsonObjectSize: 16 * 1024 * 1024,
  maxMessageSizeBytes: 48_000_000,
  maxWriteBatchSize: 100_000,
  localTime: new Date(),
  minWireVersion: 0,
  maxWireVersion: 25,
  readOnly: false,
})

const commands: Record<
  string,
  (command: Doc, collections: Collections) => Doc
> = {
  hello,
  ismaster: hello,
  isMaster: hello,
  ping: () => ({}),
  endSessions: () => ({}),

  find(command, collections) {
    let docs = getDocs(collections, command.find).filter(doc =>
      matches(doc, command.filter ?? {})
    )
    if (command.sort) docs = sortDocs(docs, command.sort)
    if (command.skip) docs = docs.slice(command.skip)
    if (command.limit) docs = docs.slice(0, Math.abs(command.limit))
    return {
      cursor: {
        id: BSON.Long.ZERO,
        ns: `${command.$db}.${command.find}`,
        firstBatch: docs.map(doc => project(doc, command.projection)),
      },
    }
  },

  insert(command, collections) {
    const docs = getDocs(collections, command.insert)
    const writeErrors: Doc[] = []
    for (const [index, doc] of command.documents.entries()) {
      if (docs.some(existing => same(existing._id, doc._id))) {
        const errmsg = `E11000 duplicate key error, _id: ${doc._id}`
        writeErrors.push({ index, code: 11000, errmsg })
      } else {
        docs.push(doc)
      }
    }
    return {
      n: command.documents.length - writeErrors.length,
      ...(writeErrors.length > 0 && { writeErrors }),
    }
  },

  update(command, collections) {
    const docs = getDocs(collections, command.update)
    const result = { n: 0, nModified: 0, upserted: [] as Doc[] }
    for (const [index, { q, u, multi, upsert }] of command.updates.entries()) {
      const matched = docs.filter(doc => matches(doc, q))
      for (const doc of multi ? matched : matched.slice(0, 1)) {
        const before = BSON.serialize(doc)
        applyUpdate(doc, u, false)
        result.n++
        if (!Buffer.from(before).equals(BSON.serialize(doc))) result.nModified++
      }
      if (matched.length === 0 && upsert) {
        const doc: Doc = {}
        for (const [key, value] of Object.entries(q as Doc)) {
          if (!key.startsWith('$') && !isOperators(value)) {
            setPath(doc, key, value)
          }
        }
        applyUpdate(doc, u, true)
        const _id = doc._id ?? new ObjectId()
        docs.push({ _id, ...doc })
        result.n++
        result.upserted.push({ index, _id })
      }
    }
    return result
  },

  delete(command, collections) {
    const docs = getDocs(collections, command.delete)
    let n = 0
    for (const { q, limit } of command.deletes) {
      for (const doc of docs.filter(doc => matches(doc, q))) {
        docs.splice(docs.indexOf(doc), 1)
        n++
        if (limit === 1) break
      }
    }
    return { n }
  },
}

function getDocs(collections: Collections, name: string) {
  if (!collections.has(name)) collections.set(name, [])
  return collections.get(name)!
}

// --- Queries and updates -----------------------------------------------------

function same(a: unknown, b: unknown) {
  const encode = (v: unknown) => Buffer.from(BSON.serialize({ v: v ?? null }))
  return encode(a).equals(encode(b))
}

function isOperators(value: unknown): value is Doc {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).some(key => key.startsWith('$'))
  )
}

/** All values at a dotted path. A path goes through every item of an array. */
function valuesAt(value: any, path: string[]): unknown[] {
  if (path.length === 0) return [value]
  if (Array.isArray(value)) {
    const byIndex = /^\d+$/.test(path[0])
      ? valuesAt(value[Number(path[0])], path.slice(1))
      : []
    return [...byIndex, ...value.flatMap(item => valuesAt(item, path))]
  }
  if (typeof value !== 'object' || value === null) return []
  return valuesAt(value[path[0]], path.slice(1))
}

export function matches(doc: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$and') return condition.every((f: Doc) => matches(doc, f))
    if (key === '$or') return condition.some((f: Doc) => matches(doc, f))
    if (key.startsWith('$')) throw new Error(`Query "${key}" is not supported`)
    return matchesValues(valuesAt(doc, key.split('.')), condition)
  })
}

function matchesValues(values: unknown[], condition: unknown): boolean {
  // A query for one value also matches an array that has the value.
  const candidates = values.flatMap(v => (Array.isArray(v) ? [v, ...v] : [v]))
  if (candidates.length === 0) candidates.push(undefined)
  if (!isOperators(condition)) {
    return candidates.some(value => same(value, condition))
  }
  const compare = (test: (order: number) => boolean, to: unknown) =>
    candidates.some(value => value != null && test(compareValues(value, to)))
  return Object.entries(condition).every(([operator, operand]) => {
    switch (operator) {
      case '$eq':
        return matchesValues(values, operand)
      case '$ne':
        return !matchesValues(values, operand)
      case '$in':
        return operand.some((item: unknown) => matchesValues(values, item))
      case '$nin':
        return !operand.some((item: unknown) => matchesValues(values, item))
      case '$all':
        return operand.every((item: unknown) => matchesValues(values, item))
      case '$exists':
        return values.some(value => value !== undefined) === Boolean(operand)
      case '$elemMatch':
        return values.some(
          value =>
            Array.isArray(value) &&
            value.some(item =>
              isOperators(operand)
                ? matchesValues([item], operand)
                : matches(item, operand)
            )
        )
      case '$gt':
        return compare(order => order > 0, operand)
      case '$gte':
        return compare(order => order >= 0, operand)
      case '$lt':
        return compare(order => order < 0, operand)
      case '$lte':
        return compare(order => order <= 0, operand)
      default:
        throw new Error(`Query operator "${operator}" is not supported`)
    }
  })
}

function compareValues(a: any, b: any) {
  const [x, y] = [a, b].map(v => (v instanceof ObjectId ? v.toHexString() : v))
  return x < y ? -1 : x > y ? 1 : 0
}

function sortDocs(docs: Doc[], sort: Doc | Map<string, number>) {
  const keys = sort instanceof Map ? [...sort] : Object.entries(sort)
  return [...docs].sort((a, b) => {
    for (const [key, direction] of keys) {
      const [x] = valuesAt(a, key.split('.'))
      const [y] = valuesAt(b, key.split('.'))
      const order = compareValues(x, y)
      if (order !== 0) return order * direction
    }
    return 0
  })
}

function project(doc: Doc, projection?: Doc): Doc {
  if (!projection || Object.keys(projection).length === 0) return doc
  const fields = Object.entries(projection).filter(([key]) => key !== '_id')
  if (fields.every(([, include]) => !include)) {
    const excluded = Object.keys(projection).filter(key => !projection[key])
    return Object.fromEntries(
      Object.entries(doc).filter(([key]) => !excluded.includes(key))
    )
  }
  const result: Doc = {}
  if (projection._id ?? true) result._id = doc._id
  for (const [key] of fields) {
    const [value] = valuesAt(doc, key.split('.'))
    if (value !== undefined) setPath(result, key, value)
  }
  return result
}

function applyUpdate(doc: Doc, update: Doc, inserting: boolean) {
  for (const [operator, fields] of Object.entries(update)) {
    if (operator === '$setOnInsert' && !inserting) continue
    for (const [path, value] of Object.entries(fields as Doc)) {
      switch (operator) {
        case '$set':
        case '$setOnInsert':
          setPath(doc, path, value)
          break
        case '$unset':
          setPath(doc, path, undefined)
          break
        case '$inc':
          setPath(
            doc,
            path,
            Number(valuesAt(doc, path.split('.'))[0] ?? 0) + value
          )
          break
        case '$push':
          setPath(doc, path, [
            ...((valuesAt(doc, path.split('.'))[0] as unknown[]) ?? []),
            value,
          ])
          break
        default:
          throw new Error(`Update operator "${operator}" is not supported`)
      }
    }
  }
}

function setPath(doc: Doc, path: string, value: unknown) {
  const keys = path.split('.')
  const last = keys.pop()!
  let target = doc
  for (const key of keys) target = target[key] ??= {}
  if (value === undefined) delete target[last]
  else target[last] = value
}
