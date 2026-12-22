import { pgTable, text, boolean, integer, timestamp, primaryKey } from 'drizzle-orm/pg-core'
import { games, versions } from './publishing'
const game = () =>
  text()
    .notNull()
    .references(() => games.id)
const time = () => timestamp({ withTimezone: true, mode: 'string' }).notNull().defaultNow()
export const players = pgTable('players', {
  id: text().primaryKey(),
  email: text().notNull().unique(),
  name: text().notNull(),
})
const owner = () =>
  text()
    .notNull()
    .references(() => players.id)
export const sessions = pgTable('player_sessions', {
  digest: text().primaryKey(),
  owner: owner(),
  expires: timestamp({ withTimezone: true }).notNull(),
})
export const reactions = pgTable(
  'reactions',
  { owner: owner(), game: game(), kind: text().notNull() },
  (t) => [primaryKey({ columns: [t.owner, t.game, t.kind] })],
)
export const comments = pgTable('comments', {
  id: text().primaryKey(),
  author: owner(),
  game: game(),
  body: text().notNull(),
  created: time(),
  hidden: boolean().notNull().default(false),
})
export const reports = pgTable(
  'reports',
  {
    comment: text()
      .notNull()
      .references(() => comments.id),
    owner: owner(),
  },
  (t) => [primaryKey({ columns: [t.comment, t.owner] })],
)
export const saves = pgTable(
  'saves',
  {
    owner: owner(),
    game: game(),
    slot: text().notNull(),
    revision: integer().notNull(),
    score: integer().notNull(),
    data: text(),
    updated: time(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.game, t.slot] })],
)
export const pins = pgTable('pins', { game: game().primaryKey() })
export const impressions = pgTable(
  'impressions',
  { card: text().notNull(), game: game(), kind: text().notNull(), created: time() },
  (t) => [primaryKey({ columns: [t.card, t.kind] })],
)
export const runs = pgTable('runs', {
  id: text().primaryKey(),
  owner: text().references(() => players.id),
  game: game(),
  snapshot: text()
    .notNull()
    .references(() => versions.snapshot),
  started: time(),
  millis: integer().notNull().default(0),
  finished: boolean().notNull().default(false),
})
