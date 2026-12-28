import {
  pgSchema,
  uuid,
  text,
  timestamp,
  jsonb,
  integer,
  bigint,
  vector,
} from 'drizzle-orm/pg-core'
import type { Analysis, Campaign, Draft, Delivery, Stage, State, Role } from '../core/contracts'
const schema = pgSchema('relay')
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
export const organizations = schema.table('organizations', {
  id: uuid().primaryKey(),
  name: text().notNull(),
})
export const members = schema.table('members', {
  org: uuid().notNull(),
  uid: uuid().notNull(),
  role: text().$type<Role>().notNull(),
})
export const runs = schema.table('runs', {
  id: uuid().defaultRandom().primaryKey(),
  org: uuid().notNull(),
  requestKey: uuid('request_key'),
  embeddingModel: text('embedding_model'),
  createdBy: uuid('created_by').notNull(),
  createdAt: time('created_at').defaultNow().notNull(),
  title: text().notNull(),
  client: text().notNull(),
  recipient: text().notNull(),
  brief: text().notNull(),
  stage: text().$type<Stage>().default('intake').notNull(),
  status: text().$type<State>().default('queued').notNull(),
  version: integer().default(0).notNull(),
  attempt: integer().default(0).notNull(),
  error: text(),
  analysis: jsonb().$type<Analysis>(),
  campaign: jsonb().$type<Campaign>(),
  draft: jsonb().$type<Draft>(),
  approved: jsonb('approved_payload').$type<Delivery>(),
  approvedBy: uuid('approved_by'),
  firstDispatch: time('first_dispatch'),
  providerId: text('provider_id'),
  lease: uuid(),
  leaseUntil: time('lease_until'),
  dueAt: time('due_at').defaultNow().notNull(),
})
export const events = schema.table('events', {
  seq: bigint({ mode: 'number' }).primaryKey(),
  org: uuid().notNull(),
  run: uuid('run_id').notNull(),
  stage: text().$type<Stage>().notNull(),
  actor: uuid(),
  at: time('at').notNull(),
  message: text().notNull(),
})
export const memory = schema.table('memory', {
  org: uuid().notNull(),
  run: uuid('run_id').notNull(),
  client: text().notNull(),
  recipient: text().notNull(),
  context: text().notNull(),
  embeddingModel: text('embedding_model'),
  embedding: vector({ dimensions: 768 }).notNull(),
})
export type Job = typeof runs.$inferSelect
