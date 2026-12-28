import { and, eq, desc, sql, inArray, ne, cosineDistance } from 'drizzle-orm'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { connectionInfo } from '../core/connections'
import { runs, events, memory, members, organizations, type Job } from './schema'
import {
  commandSchema,
  vectorSchema,
  pageRequest,
  type PageRequest,
  type Workspace,
} from '../core/contracts'
export type Database = PgDatabase<PgQueryResultHKT>
export class Conflict extends Error {}
export async function withUser<T>(db: Database, uid: string, work: (tx: Database) => Promise<T>) {
  z.uuid().parse(uid)
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('relay.uid',${uid},true)`)
    return work(tx)
  })
}
export function readWorkspaces(db: Database, uid: string, user: string, request?: PageRequest) {
  const cursor = pageRequest.optional().parse(request)
  return withUser(db, uid, async (tx) => {
    const list = await tx
      .select({
        org: members.org,
        name: organizations.name,
        role: members.role,
        config: sql<unknown>`relay.connection_status(${members.org})`,
        online: sql<boolean>`relay.worker_online()`,
      })
      .from(members)
      .innerJoin(organizations, eq(members.org, organizations.id))
      .where(eq(members.uid, uid))
      .orderBy(organizations.name)
    const result: Workspace[] = []
    for (const item of list) {
      const page = cursor?.org === item.org ? cursor.page : 0
      const size = 50
      const rows = await tx
        .select()
        .from(runs)
        .where(eq(runs.org, item.org))
        .orderBy(desc(runs.createdAt), desc(runs.id))
        .limit(size + 1)
        .offset(page * size)
      const hasMore = rows.length > size
      if (hasMore) rows.pop()
      if (cursor?.org === item.org && cursor.focus && !rows.some((r) => r.id === cursor.focus)) {
        const [target] = await tx
          .select()
          .from(runs)
          .where(and(eq(runs.id, cursor.focus), eq(runs.org, item.org)))
        if (target) rows.push(target)
      }
      const history = rows.length
        ? await tx
            .select()
            .from(events)
            .where(
              and(
                eq(events.org, item.org),
                inArray(
                  events.run,
                  rows.map((r) => r.id),
                ),
              ),
            )
            .orderBy(desc(events.seq))
        : []
      result.push({
        org: item.org,
        role: item.role,
        name: item.name,
        online: item.online,
        connections: connectionInfo.parse(item.config),
        page,
        hasMore,
        user,
        runs: rows.map(
          ({
            id,
            createdAt,
            title,
            client,
            recipient,
            brief,
            stage,
            status,
            version,
            attempt,
            error,
            analysis,
            campaign,
            draft,
            providerId,
            approved,
          }) => ({
            id,
            createdAt: createdAt.toISOString(),
            title,
            client,
            recipient,
            brief,
            stage,
            status,
            version,
            attempt,
            error,
            analysis,
            campaign,
            draft,
            providerId,
            sender: approved?.from ?? null,
            events: history
              .filter((e) => e.run === id)
              .map((e) => ({
                stage: e.stage,
                message: e.message,
                at: e.at.toISOString(),
                actor: e.actor ?? undefined,
              })),
          }),
        ),
      })
    }
    return result
  })
}
export function mutate(db: Database, uid: string, input: unknown) {
  const c = commandSchema.parse(input)
  return withUser(db, uid, async (tx) => {
    if (c.action === 'create') {
      // Serialize the per-member quota check with creation.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${uid}))`)
      const [existing] = await tx
        .select({
          id: runs.id,
          title: runs.title,
          client: runs.client,
          recipient: runs.recipient,
          brief: runs.brief,
        })
        .from(runs)
        .where(and(eq(runs.org, c.org), eq(runs.createdBy, uid), eq(runs.requestKey, c.requestKey)))
      if (existing) {
        if (
          existing.title !== c.data.title ||
          existing.client !== c.data.client ||
          existing.recipient !== c.data.recipient ||
          existing.brief !== c.data.brief
        )
          throw new Conflict(
            'This submission was already saved. Open the original run or start another one.',
          )
        return existing.id
      }
      const [usage] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(runs)
        .where(and(eq(runs.createdBy, uid), sql`created_at>now()-interval '1 hour'`))
      if (usage.n >= 20) throw new Conflict('Hourly run limit reached.')
      // Drizzle includes default columns for model inserts. This role has column-level grants.
      const { client, title, recipient, brief } = c.data
      const result = await tx
        .select({ id: sql<string>`id` })
        .from(
          sql`relay.start_run(${c.org},${uid},${client},${title},${recipient},${brief},${c.requestKey})`,
        )
      return result[0].id
    }
    if (c.action === 'approve') {
      const [row] = await tx
        .select({ info: sql<unknown>`relay.connection_status(${c.org})` })
        .from(sql`(values(1)) as x(n)`)
      const mail = connectionInfo.parse(row.info).mail
      if (!mail || mail.sender !== c.sender || mail.revision !== c.connection)
        throw new Conflict('The sending connection changed. Refresh and review the draft again.')
      await tx.execute(
        sql`select set_config('relay.sender',${mail.sender},true), set_config('relay.approval_connection',${mail.revision},true)`,
      )
    }
    const [updated] = await tx
      .update(runs)
      .set(
        c.action === 'edit'
          ? { draft: c.data }
          : { status: c.action === 'reject' ? 'declined' : 'queued' },
      )
      .where(
        and(
          eq(runs.id, c.id),
          eq(runs.org, c.org),
          eq(runs.version, c.version),
          eq(runs.status, c.action === 'retry' ? 'failed' : 'review'),
        ),
      )
      .returning({ id: runs.id })
    if (!updated)
      throw new Conflict(
        'This run changed or you no longer have access. Refresh and review it again.',
      )
    return updated.id
  })
}
export type Claim = { tenant: string; job: string; token: string }
export async function claim(db: Database): Promise<Claim | undefined> {
  const [ticket] = await db
    .select({ tenant: sql<string>`tenant`, job: sql<string>`job`, token: sql<string>`token` })
    .from(sql`relay.claim()`)
  return ticket
}
async function scoped<T>(db: Database, c: Claim, fn: (tx: Database) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local search_path = pg_catalog,extensions`)
    await tx.execute(
      sql`select set_config('relay.org',${c.tenant},true), set_config('relay.job',${c.job},true), set_config('relay.lease',${c.token},true)`,
    )
    return fn(tx)
  })
}
function match(c: Claim) {
  return and(
    eq(runs.id, c.job),
    eq(runs.org, c.tenant),
    eq(runs.lease, c.token),
    eq(runs.status, 'running'),
    sql`lease_until>clock_timestamp()`,
  )
}
export function loadJob(db: Database, c: Claim) {
  return scoped(db, c, async (tx) => {
    const [job] = await tx.select().from(runs).where(match(c))
    if (!job) throw new Conflict('Lease lost')
    let context: string[] = []
    if (job.stage === 'campaign' && job.embeddingModel) {
      const [v] = await tx
        .select({ vec: memory.embedding })
        .from(memory)
        .where(and(eq(memory.org, c.tenant), eq(memory.run, c.job)))
      const distance = cosineDistance(memory.embedding, vectorSchema.parse(v?.vec))
      const docs = await tx
        .select({ content: memory.context })
        .from(memory)
        .where(
          and(
            eq(memory.org, c.tenant),
            eq(memory.client, job.client),
            eq(memory.embeddingModel, job.embeddingModel),
            eq(memory.recipient, job.recipient),
            ne(memory.run, c.job),
            sql`${distance}<0.4`,
          ),
        )
        .orderBy(distance)
        .limit(2)
      context = docs.map((d) => d.content)
    }
    return { job, context }
  })
}
export type Patch = Partial<
  Pick<
    Job,
    'analysis' | 'campaign' | 'draft' | 'providerId' | 'stage' | 'status' | 'error' | 'attempt'
  >
> & { embedding?: number[]; delay?: number }
export function checkpoint(db: Database, c: Claim, p: Patch) {
  return scoped(db, c, async (tx) => {
    const [job] = await tx.select().from(runs).where(match(c)).for('update')
    if (!job) throw new Conflict('Lease lost')
    const { embedding, delay = 0, ...changes } = p
    if (embedding && p.analysis) {
      await tx.insert(memory).values({
        org: c.tenant,
        run: c.job,
        client: job.client,
        recipient: job.recipient,
        embedding: vectorSchema.parse(embedding),
        context: JSON.stringify(p.analysis),
      })
    }
    const result = await tx
      .update(runs)
      .set({
        ...changes,
        lease: null,
        leaseUntil: null,
        dueAt: sql`clock_timestamp()+${delay}::int * interval '1 second'`,
      })
      .where(match(c))
    const changed = result as unknown as { count?: number; affectedRows?: number }
    if ((changed.count ?? changed.affectedRows) !== 1) throw new Conflict('Lease lost')
  })
}
