import type { PgliteQueryResultHKT } from 'drizzle-orm/pglite'
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres'

import type { PgDatabase } from 'drizzle-orm/pg-core'
export type Database = PgDatabase<PgliteQueryResultHKT | NodePgQueryResultHKT>
