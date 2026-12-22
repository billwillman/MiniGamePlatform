export const wishStates = ['pending', 'published', 'planned', 'delivered', 'rejected', 'hidden'] as const
export type WishState = (typeof wishStates)[number]
export type WishAction = Exclude<WishState, 'pending'> | 'dismiss'
export type WishView =
  | 'latest'
  | 'mine'
  | 'voted'
  | 'planned'
  | 'review'
  | 'public'
  | 'reports'
  | 'archive'
export type Wish = {
  id: string
  title: string
  detail: string
  author: string
  state: WishState
  created: string
  feedback: string
  revision: number
  votes: number
  voted: boolean
  mine: boolean
  reported: boolean
  complaint?: { id: string; reason: string } | null
}
export type WishPage = { items: Wish[]; cursor: string | null }
export const wishActions: Record<WishState, WishAction[]> = {
  pending: ['published', 'rejected'],
  published: ['planned', 'delivered', 'hidden'],
  planned: ['delivered', 'published', 'hidden'],
  delivered: ['hidden'],
  rejected: [],
  hidden: ['published'],
}
