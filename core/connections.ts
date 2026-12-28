import { z } from 'zod'
export const apiKey = z
  .string()
  .trim()
  .min(16)
  .max(512)
  .regex(/^[A-Za-z0-9._-]+$/)
export const modelId = z.string().regex(/^gemini-[a-zA-Z0-9.-]{1,100}$/)
export const choice = z.strictObject({ model: modelId, embedding: modelId })
const base = { revision: z.uuid(), changedAt: z.string() }
export const connectionInfo = z.strictObject({
  ai: z
    .strictObject({
      ...base,
      provider: z.literal('gemini'),
      model: modelId,
      embedding: modelId,
      sender: z.null(),
    })
    .optional(),
  mail: z
    .strictObject({
      ...base,
      provider: z.enum(['gmail', 'resend']),
      model: z.null(),
      embedding: z.null(),
      sender: z.email(),
    })
    .optional(),
})
export type Connections = z.infer<typeof connectionInfo>
const change = { org: z.uuid(), expected: z.uuid().nullable(), consent: z.literal(true) }
export const connectionRequest = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('gemini'),
    ...change,
    key: apiKey,
    choice: choice.optional(),
    browse: z.literal(true).optional(),
  }),
  z.strictObject({ action: z.literal('gmail'), ...change }),
  z.strictObject({
    action: z.literal('resend'),
    ...change,
    sender: z.email().max(254),
    key: apiKey.refine((k) => k.startsWith('re_')),
  }),
  z.strictObject({
    action: z.literal('remove'),
    org: z.uuid(),
    slot: z.enum(['ai', 'mail']),
    expected: z.uuid(),
  }),
])
export type ConnectionRequest = z.infer<typeof connectionRequest>
export type Catalog = { models: string[]; embeddings: string[] }
export type ConnectionApi = {
  connect: (
    input: ConnectionRequest,
  ) => Promise<{ error?: string; catalog?: Catalog; success?: boolean; url?: string }>
}
