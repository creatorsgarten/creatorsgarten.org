import { MONGO_ADDRESS } from 'astro:env/server'
import { MongoClient } from 'mongodb'

import type { DeviceAuthorization } from '$types/mongo/DeviceAuthorization'
import type { GardenAccess } from '$types/mongo/GardenAccess'
import type { GitHubTeam } from '$types/mongo/GitHubTeam'
import type { OAuthAudit } from '$types/mongo/OAuthAudit'
import type { User } from '$types/mongo/User'
import type { WikiAgentKey } from '$types/mongo/WikiAgentKey'
import type { WorkingGroup } from '$types/mongo/WorkingGroup'
import type { WorkingGroupMember } from '$types/mongo/WorkingGroupMember'

const globalMongo = global as unknown as {
  mongo?: MongoClient
}

export const mongo = globalMongo.mongo || new MongoClient(MONGO_ADDRESS)

if (!import.meta.env.PROD) globalMongo.mongo = mongo

// We can call `.db` and `.collection` as much as we like.
// Until we actually make a query, it won't connect to the database.

const db = mongo.db('creatorsgarten-org')

export const collections = {
  users: db.collection<User>('users'),
  gardenAccesses: db.collection<GardenAccess>('gardenAccesses'),
  gitHubTeams: db.collection<GitHubTeam>('gitHubTeams'),
  oAuthAudits: db.collection<OAuthAudit>('oAuthAudits'),
  deviceAuthorizations: db.collection<DeviceAuthorization>(
    'deviceAuthorizations'
  ),
  wikiAgentKeys: db.collection<WikiAgentKey>('wikiAgentKeys'),
  workingGroups: db.collection<WorkingGroup>('workingGroups'),
  workingGroupMembers: db.collection<WorkingGroupMember>('workingGroupMembers'),
}
