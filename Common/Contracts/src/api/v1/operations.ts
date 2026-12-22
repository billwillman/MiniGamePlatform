export interface InstanceStatus {
  instance: string
  total: number
  active: number
  peak: number
  limit: number
  failures: number
  rejected: number
  slow: number
  pool: { used: number; waiting: number; max: number }
  lastAlert: { reason: string; at: string } | null
}
