import { pgTable, text, integer, serial, jsonb, boolean } from 'drizzle-orm/pg-core'
import type { GameManifest } from '@mini/contracts'

export type FileIndex = Record<string, { hash: string; size: number; br?: boolean }>
export const games = pgTable('games', {
  id: text().primaryKey(),
  position: serial().notNull(),
  revision: integer().notNull().default(0),
  live: text(),
})
export const versions = pgTable('versions', {
  snapshot: text().primaryKey(),
  game: text()
    .notNull()
    .references(() => games.id),
  number: integer().notNull(),
  manifest: jsonb().$type<GameManifest>().notNull(),
  files: jsonb().$type<FileIndex>().notNull(),
  bytes: integer().notNull(),
  created: text().notNull(),
  approved: boolean().notNull().default(false),
})
export const changes = pgTable('changes', {
  id: serial().primaryKey(),
  game: text().notNull(),
  revision: integer().notNull(),
  action: text().notNull(),
  previous: text(),
  target: text(),
  created: text().notNull(),
})
