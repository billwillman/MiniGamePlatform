import { msg } from '@mini/web-shared'
import { isPlatformResult, type PlatformRequest, type PlatformResult } from '@mini/contracts'
import type { Game } from '../feed/catalog'
import { api, ApiError } from './player-api'
import { attachPlatformPanel } from './platform-panel'
import {postpone} from '../bridge/deferred'

export function platformHandler(
  game: Game,
  actor: () => string,
  runId: () => Promise<string> | undefined,
) {
  const { snapshot, sdk } = game
  const path = '/platform/' + game.id
  const read = async (board?: string, signal?: AbortSignal, rivals = false, period = 'all', following = false) => {
    const data = await api<PlatformResult>(
      path + '?snapshot=' + snapshot + (board ? '&board=' + board : '') + (rivals ? '&rivals=1' : '') +
        (board && import.meta.env.VITE_P50 === '1' ? '&period=' + period + (following ? '&following=1' : '') : ''),
      undefined,
      actor(),
      false,
      6000,
      signal,
    )
    if (!isPlatformResult(data) || data.kind !== (rivals ? 'rivals' : board ? 'board' : 'progress'))
      throw new Error(msg('游戏数据格式异常'))
    return data
  }
  attachPlatformPanel(game, actor, read)
  if (!sdk || !snapshot) return
  const owner = actor()
  return async (request: PlatformRequest): Promise<PlatformResult> => {
    try {
      if (owner !== actor()) return { kind: 'error', code: 'expired' }
      if (request.kind === 'progress') return await read()
      if (request.kind === 'board') return await read(request.board, undefined, false, request.period, request.following)
      if (!owner) return { kind: 'error', code: 'login' }
      if (request.kind === 'rivals') return await read(request.board, undefined, true)
      const run = await runId()
      if (!run || actor() !== owner) return { kind: 'error', code: 'expired' }
      const data = await api<PlatformResult>(path, { snapshot, run, request }, owner, true).catch((e)=>{
        if(import.meta.env.VITE_P50==='1'&&request.kind==='score'&&e instanceof ApiError&&[0,503,504].includes(e.status))
          postpone({actor:owner,game:game.id,run,request,snapshot,ruleVersion:sdk.ruleVersion??1})
        throw e
      })
      if (!isPlatformResult(data) || data.kind !== request.kind)
        return { kind: 'error', code: 'invalid' }
      return data
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0
      return {
        kind: 'error',
        code:
          status === 401
            ? 'login'
            : status === 409
              ? 'expired'
              : status === 400
                ? 'invalid'
                : status === 429 || status === 503
                  ? 'busy'
                  : 'unavailable',
      }
    }
  }
}
