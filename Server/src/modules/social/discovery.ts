import { sql } from 'drizzle-orm'
import { audienceRatings, contentLabels } from '@mini/contracts'
import type { DiscoveryGame, DiscoveryPage } from '@mini/contracts'
import type { Database } from '../../infrastructure/database'
import { Problem } from '../publishing/problem'
import { cursor, identity, page, pageSize, visible } from './members'

export async function discover(
  db: Database,
  viewer: string,
  query: Record<string, string>,
): Promise<DiscoveryPage> {
  const { channel = 'recommended', genre = '', q = '', owner = '', before } = query
  if (
    !['recommended', 'community', 'following'].includes(channel) ||
    [genre, q, owner].some((v) => v.length > 80 || v.includes('\0'))
  )
    throw new Problem('发现筛选条件无效', 400)
  if (channel === 'following' && !viewer) throw new Problem('请先登录', 401)
  const recommended = channel === 'recommended'
  const product = import.meta.env.VITE_P39 === '1'
  const { sort = 'new', rating = '', label = '', exclude = '', played = '' } = product ? query : {}
  if (
    !['new', 'old', 'rank'].includes(sort) ||
    (sort === 'rank' && !owner) ||
    (rating && rating !== 'unrated' && !audienceRatings.some((k) => k === rating)) ||
    [label, exclude].some((v) => v && !contentLabels.some((k) => k === v)) ||
    !['', 'yes', 'no'].includes(played)
  )
    throw new Problem('发现筛选条件无效', 400)
  if (played && !viewer) throw new Problem('请先登录', 401)
  const sequence =
    sort === 'rank'
      ? sql`(o.display_rank::bigint*2147483648+d.position)`
      : sort === 'old'
        ? sql`(2147483648::bigint-d.position)`
        : sql`d.position`
  const history = !viewer
    ? sql`false`
    : recommended
      ? sql`EXISTS(SELECT FROM recent_games WHERE owner=${viewer} AND game=d.game AND NOT hidden)`
      : sql`EXISTS(SELECT FROM community_opens WHERE actor=${viewer} AND game=d.game)`
  const extra = product ? sql`LEFT JOIN version_details info ON info.snapshot=d.snapshot` : sql.empty()
  const labels = sql`FROM discovery_cards d
    LEFT JOIN game_owners o ON o.game=d.game
    ${extra}
    ${
      recommended
        ? sql`JOIN games g ON g.id=d.game AND g.live=d.snapshot`
        : sql`JOIN game_channels c ON c.game=d.game AND c.community=d.snapshot AND NOT c.blocked
          JOIN version_details vd ON vd.snapshot=d.snapshot AND vd.published`
    }
    ${channel === 'following' ? sql`JOIN follows f ON f.target=o.owner AND f.owner=${viewer}` : sql``}
    WHERE d.channel=${recommended ? 'recommended' : 'community'}
      ${owner ? sql`AND o.owner=${owner}` : sql``}
      AND (o.owner IS NULL OR (${visible(viewer, sql`o.owner`)}))`
  const match = q.trim().toLowerCase().replace(/[!%_]/g, '!$&')
  const localMatch =
    product && match && ['ja', 'en'].includes(query.lang)
      ? sql`OR EXISTS(
    SELECT FROM versions local WHERE local.snapshot=d.snapshot AND
    (lower(local.manifest#>>'{locales,en,title}') LIKE ${'%' + match + '%'} ESCAPE '!'
      OR lower(local.manifest#>>'{locales,ja,title}') LIKE ${'%' + match + '%'} ESCAPE '!'))`
      : sql.empty()
  const { rows } = await db.execute<DiscoveryGame & { seq: string }>(sql`
    WITH results AS (
      SELECT d.*,o.owner,${sequence} AS ord
      ${product ? sql`,o.display_rank AS rank,${history} AS played` : sql.empty()} ${labels}
      AND ${sequence} < ${cursor(before)}::bigint
      ${rating ? sql`AND coalesce(info.metadata->>'rating','unrated')=${rating}` : sql.empty()}
      ${label ? sql`AND (info.metadata->'labels') ? ${label}` : sql.empty()}
      ${exclude ? sql`AND info.metadata ? 'labels' AND NOT ((info.metadata->'labels') ? ${exclude})` : sql.empty()}
      ${played ? sql`AND ${history}=${played === 'yes'}` : sql.empty()}
      ${genre ? sql`AND d.genre=${genre}` : sql``}
      ${match ? sql`AND (d.searchable LIKE ${'%' + match + '%'} ESCAPE '!' ${localMatch} OR o.owner IN (SELECT id FROM players WHERE lower(name) LIKE ${'%' + match + '%'} ESCAPE '!'))` : sql``}
      ORDER BY ord DESC LIMIT ${pageSize + 1}
    )
    SELECT d.game AS id, d.ord::text AS seq, d.snapshot,d.genre,
      ${product ? sql`d.rank,d.played,details.metadata->>'rating' AS rating,details.metadata->'labels' AS labels,` : sql.empty()}
      ${product && query.lang === 'ja' ? sql`coalesce(v.manifest#>>'{locales,ja,title}',v.manifest#>>'{locales,en,title}',v.manifest->>'title') AS title,coalesce(v.manifest#>>'{locales,ja,hint}',v.manifest#>>'{locales,en,hint}',v.manifest->>'hint') AS hint` : query.lang === 'en' ? sql`coalesce(v.manifest#>>'{locales,en,title}',v.manifest->>'title') AS title,coalesce(v.manifest#>>'{locales,en,hint}',v.manifest->>'hint') AS hint` : sql`v.manifest->>'title' AS title,v.manifest->>'hint' AS hint`},
      coalesce(nullif(details.metadata->>'cover',''),'cover.png') AS cover,
      CASE WHEN p.id IS NOT NULL THEN ${identity} END AS author,
      coalesce(stats.likes,0)::float8 AS likes,coalesce(stats.plays,0)::float8 AS plays
    FROM results d JOIN versions v ON v.snapshot=d.snapshot
      LEFT JOIN version_details details ON details.snapshot=d.snapshot
      LEFT JOIN players p ON d.owner=p.id LEFT JOIN player_profiles pr ON pr.owner=p.id
      ${
        import.meta.env.VITE_NEXT === '1' && !recommended && query.stats === 'snapshot'
          ? sql`LEFT JOIN LATERAL (SELECT sum(opens) AS plays,sum(likes) AS likes FROM community_counts WHERE snapshot=d.snapshot) stats ON true`
          : sql`LEFT JOIN LATERAL (SELECT sum(value) FILTER(WHERE metric='play') AS plays,
        sum(value) FILTER(WHERE metric='like') AS likes FROM game_counts
        WHERE game=d.game AND metric IN ('play','like')) stats ON true`
      }
    ORDER BY d.ord DESC`)
  const genres =
    before || genre || match || owner
      ? []
      : (
          await db.execute<{ genre: string }>(
            sql`SELECT DISTINCT d.genre ${labels} ORDER BY d.genre LIMIT 32`,
          )
        ).rows.map((row) => row.genre)
  return { ...page(rows), genres }
}
