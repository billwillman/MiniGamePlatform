import type { Reply } from './player'
import type { ContentInfo } from './publishing'

export type SocialPage<T> = { items: T[]; next: string | null }
export type Person = { id: string; name: string; avatar: string }
export type PublicPlayer = Person & {
  bio: string
  creator: boolean
  following: number
  followers: number
  followed: boolean
  restricted: boolean
}
export type DiscoveryChannel = 'recommended' | 'community' | 'following'
export type DiscoveryGame = Pick<ContentInfo, 'rating' | 'labels'> & {
  played?: boolean
  rank?: number
  id: string
  title: string
  snapshot: string
  genre: string
  hint: string
  cover: string
  author: Person | null
  likes: number
  plays: number
}
export type DiscoveryPage = SocialPage<DiscoveryGame> & { genres: string[] }
export type SocialComment = Reply & {
  authorId: string
  avatar: string
  parent: string | null
  quote: string | null
  to: string | null
}
export type SocialNotification = {
  id: string
  actor: Person
  kind: 'follow' | 'comment' | 'reply' | 'like'
  game: string | null
  title: string | null
  body: string | null
  created: string
  unread: boolean
}
export type SocialInbox = SocialPage<SocialNotification> & { unread: boolean }
export type SocialReport = {
  id: string
  target: string
  name: string
  bio: string
  reason: string
  created: string
  hidden: boolean | null
}
