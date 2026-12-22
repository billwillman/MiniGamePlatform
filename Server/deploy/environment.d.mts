export function runtimeMode(local?: boolean, value?: string): 'development' | 'staging' | 'production'
export function stagingOrigins(ip?: string): string[]
export function checkTestDatabase(url: URL): void
export function configureBuild(env: NodeJS.ProcessEnv, allowStaging: boolean): string[]
