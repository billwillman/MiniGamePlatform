export const leaderboardSize = 20
export type BoardEntry = { name: string; score: number; mine: boolean }
export type ChallengeBoard = { version: 1; entries: BoardEntry[]; best: number | null }
export type ChallengeAttempt = { attempt: string }
