import { MongoClient, ObjectId } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startMongoStub } from './mongo.ts'

let stub: Awaited<ReturnType<typeof startMongoStub>>
let client: MongoClient

beforeAll(async () => {
  stub = await startMongoStub()
  client = new MongoClient(stub.url)
})
beforeEach(() => stub.collections.clear())
afterAll(async () => {
  await client.close()
  stub.close()
})

const things = () => client.db('test').collection('things')

describe('MongoDB stub, through the real driver', () => {
  it('keeps the types of what it stores', async () => {
    const owner = new ObjectId()
    const at = new Date('2026-01-01')
    const { insertedId } = await things().insertOne({ owner, at, tags: ['a'] })
    expect(await things().findOne({ _id: insertedId })).toEqual({
      _id: insertedId,
      owner,
      at,
      tags: ['a'],
    })
    expect(await things().findOne({ owner: new ObjectId() })).toBeNull()
  })

  it('queries nested fields, lists and ranges', async () => {
    await things().insertMany([
      { n: 1, tags: ['a', 'b'], deep: { list: [{ key: 'x' }] } },
      { n: 2, tags: ['b'] },
      { n: 3 },
    ])
    const find = async (filter: object) =>
      (await things().find(filter).sort({ n: 1 }).toArray()).map(doc => doc.n)
    expect(await find({ 'deep.list.key': 'x' })).toEqual([1])
    expect(await find({ tags: 'b' })).toEqual([1, 2])
    expect(await find({ n: { $in: [1, 3] } })).toEqual([1, 3])
    expect(await find({ n: { $gte: 2 } })).toEqual([2, 3])
    expect(await find({ tags: { $exists: false } })).toEqual([3])
    expect(await find({ n: { $ne: 1 }, tags: 'b' })).toEqual([2])
    expect(
      await find({
        tags: { $all: ['a', 'b'].map(tag => ({ $elemMatch: { $eq: tag } })) },
      })
    ).toEqual([1])
  })

  it('updates, and inserts when nothing matches', async () => {
    const update = (name: string) =>
      things().updateOne(
        { uid: 1 },
        { $set: { name, 'info.seen': true } },
        { upsert: true }
      )
    expect(await update('first')).toMatchObject({ upsertedCount: 1 })
    expect(await update('second')).toMatchObject({ modifiedCount: 1 })
    expect(await update('second')).toMatchObject({
      matchedCount: 1,
      modifiedCount: 0,
    })
    expect(
      await things().findOne({ uid: 1 }, { projection: { _id: 0 } })
    ).toEqual({ uid: 1, name: 'second', info: { seen: true } })
    await things().updateOne({ uid: 1 }, { $push: { list: 'a' } as object })
    await things().updateOne({ uid: 1 }, { $push: { list: 'b' } as object })
    expect(await things().findOne({ uid: 1 })).toMatchObject({
      list: ['a', 'b'],
    })
  })

  it('projects and deletes', async () => {
    const { insertedId: _id } = await things().insertOne({ a: 1, b: 2 })
    expect(await things().findOne({ _id }, { projection: { a: 1 } })).toEqual({
      _id,
      a: 1,
    })
    expect(await things().deleteOne({ _id })).toMatchObject({ deletedCount: 1 })
    expect(await things().find().toArray()).toEqual([])
  })

  it('fails loudly on what it does not support', async () => {
    await things().insertOne({ a: 1 })
    await expect(things().findOne({ a: { $mod: [2, 0] } })).rejects.toThrow(
      '"$mod" is not supported'
    )
    await expect(things().countDocuments()).rejects.toThrow(
      '"aggregate" is not supported'
    )
  })
})
