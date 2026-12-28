import { z } from 'zod'

const text = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !s.includes('\0'))
const line = (max: number) => text(max).refine((s) => !/[\r\n\u0000-\u001f\u007f]/.test(s))
export const email = z.email().max(254)
export const briefSchema = z.strictObject({
  title: line(80),
  client: line(70),
  recipient: email,
  brief: text(6000, 20),
})
export const analysisSchema = z.strictObject({
  objective: line(300),
  audience: line(240),
  voice: line(140),
  constraints: z.array(line(220)).max(6),
})
export const campaignSchema = z
  .strictObject({
    headline: line(140),
    approach: text(850),
    assets: z
      .array(
        z.strictObject({
          channel: line(70),
          copy: text(1200),
          cta: line(140),
        }),
      )
      .min(1)
      .max(6),
  })
  .refine((c) => new Set(c.assets.map((a) => a.channel.toLowerCase())).size === c.assets.length)
export const draftSchema = z.strictObject({ subject: line(160), body: text(3500, 10) })
export const deliverySchema = z.strictObject({ from: email, to: email, ...draftSchema.shape })
export const vectorSchema = z
  .array(z.number().finite().min(-1e6).max(1e6))
  .length(768)
  .refine((v) => v.some((n) => n !== 0))
export const proposals = {
  intake: z.strictObject({ tool: z.literal('record_analysis'), args: analysisSchema }),
  campaign: z.strictObject({ tool: z.literal('save_campaign'), args: campaignSchema }),
  draft: z.strictObject({ tool: z.literal('save_draft'), args: draftSchema }),
}
export const stages = ['intake', 'campaign', 'draft', 'approval', 'dispatch'] as const
export const states = [
  'queued',
  'running',
  'backoff',
  'failed',
  'review',
  'completed',
  'declined',
  'uncertain',
] as const
export const roles = ['owner', 'reviewer', 'editor', 'viewer'] as const
export type Role = (typeof roles)[number]
export type Stage = (typeof stages)[number]
export type State = (typeof states)[number]
export type Brief = z.infer<typeof briefSchema>
export type Analysis = z.infer<typeof analysisSchema>
export type Campaign = z.infer<typeof campaignSchema>
export type Draft = z.infer<typeof draftSchema>
export type Delivery = z.infer<typeof deliverySchema>
export type EventItem = { message: string; at: string; stage: Stage; actor?: string }
export type Run = Brief & {
  id: string
  createdAt: string
  version: number
  stage: Stage
  status: State
  analysis: Analysis | null
  campaign: Campaign | null
  draft: Draft | null
  events: EventItem[]
  error: string | null
  attempt: number
  providerId?: string | null
  sender?: string | null
}
export const pageRequest = z.strictObject({
  org: z.uuid(),
  page: z.int().min(0).max(1000000),
  focus: z.uuid().optional(),
})
export type PageRequest = z.infer<typeof pageRequest>
export type Workspace = {
  page: number
  hasMore: boolean
  org: string
  name: string
  role: Role
  user: string
  connections: import('./connections').Connections
  online: boolean
  runs: Run[]
}
export const identity = z.strictObject({
  org: z.uuid(),
  id: z.uuid(),
  version: z.int().nonnegative(),
})
export const commandSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    requestKey: z.uuid(),
    org: z.uuid(),
    data: briefSchema,
  }),
  identity.extend({ action: z.literal('edit'), data: draftSchema }),
  identity.extend({ action: z.literal('approve'), sender: email, connection: z.uuid() }),
  identity.extend({ action: z.literal('reject') }),
  identity.extend({ action: z.literal('retry') }),
])
export type Command = z.infer<typeof commandSchema>
export const canReview = (r: Role) => r === 'owner' || r === 'reviewer'
export const canWrite = (r: Role) => r === 'owner' || r === 'editor'
export function canRetry(r: Role, stage: Stage) {
  return stage === 'dispatch' ? canReview(r) : canWrite(r)
}

export const workspaceName = line(80)
export const grantSchema = z.strictObject({
  org: z.uuid(),
  address: email,
  role: z.enum(['editor', 'reviewer', 'viewer']),
})
export type Grant = z.infer<typeof grantSchema>
export type Person = { address: string; role: Role; pending: boolean }
