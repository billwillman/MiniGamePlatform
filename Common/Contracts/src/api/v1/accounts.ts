export type CreatorState = 'pending' | 'active' | 'rejected' | 'suspended'
export type CreatorRequest = {
  id: string
  name: string
  reason: string
  status: CreatorState
  revision: number
}
export type UserProfile = {
  id: string
  name: string
  bio: string
  avatar: string
  creator: CreatorState | 'none'
}
export const avatarIds = ['', 'star', 'leaf', 'bolt', 'moon', 'heart']
