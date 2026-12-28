/** Who is in a team on GitHub. The site keeps a copy, to not ask each time. */
export type GitHubTeam = {
  /** For example `creatorsgarten/creators` */
  _id: string
  members: GitHubTeamMember[]
  /** When GitHub gave us this list */
  checkedAt: Date
}

export type GitHubTeamMember = { id: number; login: string }
