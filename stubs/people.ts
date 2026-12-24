/**
 * Made-up people you can sign in as. Each one covers a different level of
 * access. `/__stubs` lists them.
 */
import { ObjectId } from 'mongodb'

export interface Person {
  /** Eventpop user ID */
  id: number
  name: string
  email: string
  about: string
  /** Whether MongoDB already knows this person before they sign in. */
  returning: boolean
  github?: GitHubAccount
  username?: string
  roles?: string[]
  tickets: { eventId: number; type: string }[]
}

export interface GitHubAccount {
  id: number
  login: string
  /** Members of the "creators" team on GitHub may edit the wiki. */
  isCreator: boolean
}

export const gitHubAccounts = {
  mali: { id: 9000001, login: 'stub-mali', isCreator: true },
  nok: { id: 9000002, login: 'stub-nok', isCreator: false },
  spare: { id: 9000003, login: 'stub-spare', isCreator: true },
} satisfies Record<string, GitHubAccount>

export const people = {
  mali: {
    id: 101,
    name: 'Mali Stub',
    email: 'mali@stubs.test',
    about: 'Can edit the wiki. Has a username, a ticket and door access.',
    returning: true,
    github: gitHubAccounts.mali,
    username: 'mali',
    roles: ['g0'],
    tickets: [{ eventId: 13900, type: 'Staff' }],
  },
  nok: {
    id: 102,
    name: 'Nok Stub',
    email: 'nok@stubs.test',
    about: 'Has GitHub connected, but is not in the "creators" team.',
    returning: true,
    github: gitHubAccounts.nok,
    tickets: [{ eventId: 13900, type: 'General' }],
  },
  ton: {
    id: 103,
    name: 'Ton Stub',
    email: 'ton@stubs.test',
    about: 'Signs in for the first time. Nothing is connected yet.',
    returning: false,
    tickets: [],
  },
} satisfies Record<string, Person>

export type PersonKey = keyof typeof people

export const isPersonKey = (key: string): key is PersonKey =>
  Object.hasOwn(people, key)

export const isGitHubAccountKey = (
  key: string
): key is keyof typeof gitHubAccounts => Object.hasOwn(gitHubAccounts, key)

export function seedUsers() {
  return Object.values<Person>(people)
    .filter(person => person.returning)
    .map(person => ({
      _id: new ObjectId(person.id.toString(16).padStart(24, '0')),
      uid: person.id,
      name: person.name,
      email: person.email,
      avatar: '/images/garten.jpg',
      ...(person.username && { username: person.username }),
      roles: person.roles ?? [],
      events: [],
      connections: person.github
        ? {
            github: { id: person.github.id, username: person.github.login },
          }
        : {},
      accessedAt: new Date(0),
    }))
}
