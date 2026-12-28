import { sql } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { workspaceName, grantSchema, type Role } from '../core/contracts'
import { withUser, type Database } from './store'

export function limiter(db: Database, key: string, max: number, seconds: number) {
  const bucket = createHash('sha256').update(key).digest('hex')
  return db
    .select({ ok: sql<boolean>`relay.throttle(${bucket},${max},${seconds})` })
    .from(sql`(values (1)) as x(n)`)
    .then(([r]) => r.ok)
}
export function createWorkspace(db: Database, uid: string, name: string) {
  return withUser(db, uid, async (tx) => {
    const [r] = await tx
      .select({
        id: sql<string>`relay.open_workspace(${workspaceName.parse(name)})`,
      })
      .from(sql`(values (1)) as x(n)`)
    return r.id
  })
}
export function accept(db: Database, uid: string) {
  return withUser(db, uid, async (tx) => {
    await tx.execute(sql`select relay.accept_access()`)
  })
}
export function team(db: Database, uid: string, org: string) {
  return withUser(db, uid, (tx) =>
    tx
      .select({
        address: sql<string>`address`,
        role: sql<Role>`role`,
        pending: sql<boolean>`pending`,
      })
      .from(sql`relay.roster(${z.uuid().parse(org)})`),
  )
}
export function manage(db: Database, uid: string, input: unknown) {
  const { org, address, role } = grantSchema
    .extend({ role: grantSchema.shape.role.nullable() })
    .parse(input)
  return withUser(db, uid, async (tx) => {
    await tx.execute(sql`select relay.manage_access(${org},${address},${role})`)
  })
}
export async function online(db: Database) {
  const [r] = await db
    .select({ ok: sql<boolean>`relay.worker_online()` })
    .from(sql`(values (1)) as x(n)`)
  return r.ok
}
