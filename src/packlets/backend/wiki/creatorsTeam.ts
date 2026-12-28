import { collections } from '$constants/mongo'
import type { GitHubTeam, GitHubTeamMember } from '$types/mongo/GitHubTeam'
import { fetchTeamMembers } from './fetchTeamMembers'

const org = 'creatorsgarten'
const team = 'creators'
const _id = `${org}/${team}`

const minute = 60_000

/** From this age, get a new list in the background. */
const refreshAfter = 5 * minute
/** From this age, do not use the list. */
const maxAge = 24 * 60 * minute
/** Someone who is not in the list may have just joined, so look again. */
const lookAgainAfter = minute

/**
 * Finds someone in the "creators" team by their GitHub ID. People in the team
 * do not have to wait for GitHub, unless it has not answered for a day.
 *
 * Throws when there is no list to decide with.
 */
export async function findCreator(
  gitHubId: number
): Promise<GitHubTeamMember | undefined> {
  const find = (list: GitHubTeam) =>
    list.members.find(member => member.id === gitHubId)

  const list = await collections.gitHubTeams.findOne({ _id })
  const age = list ? Date.now() - list.checkedAt.getTime() : Infinity
  if (!list || age >= maxAge) return find(await refresh())

  const member = find(list)
  if (member) {
    if (age >= refreshAfter) refresh().catch(logError)
    return member
  }
  if (age < lookAgainAfter) return undefined
  return find(
    await refresh().catch(error => {
      logError(error)
      return list
    })
  )
}

let refreshing: Promise<GitHubTeam> | undefined

/** Gets a new list. If that fails, the one we have stays. */
const refresh = () =>
  (refreshing ??= fetchList().finally(() => {
    refreshing = undefined
  }))

async function fetchList(): Promise<GitHubTeam> {
  const checkedAt = new Date()
  const members = await fetchTeamMembers(org, team)
  await collections.gitHubTeams.updateOne(
    { _id },
    { $set: { members, checkedAt } },
    { upsert: true }
  )
  console.log(`[creators-team] GitHub lists ${members.length} people`)
  return { _id, members, checkedAt }
}

const logError = (error: unknown) =>
  console.error('[creators-team] Unable to get a new list:', error)
