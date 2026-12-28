import { type Claim } from './store'
import { ConnectionError } from './connections'
import { UncertainDelivery } from './google'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  analysisSchema,
  briefSchema,
  campaignSchema,
  deliverySchema,
  draftSchema,
  proposals,
  vectorSchema,
  type Delivery,
} from '../core/contracts'
import { checkpoint, claim, Conflict, loadJob, type Database, type Patch } from './store'
import type { Job } from './schema'
export type Agent = keyof typeof proposals
export interface Tools {
  generate: (stage: Agent, input: object) => Promise<unknown>
  embed: (brief: string) => Promise<unknown>
  deliver: (payload: Delivery, key: string) => Promise<unknown>
}
export class ProviderError extends Error {
  constructor(
    readonly retryable: boolean,
    readonly code: number,
  ) {
    super('Provider request failed')
  }
}

export async function step(
  job: Job,
  context: string[],
  tools: Tools,
  now = Date.now(),
): Promise<Patch> {
  const { title, client, recipient, brief, stage } = job
  const next = { status: 'queued', attempt: 0 } as const
  briefSchema.parse({ title, client, recipient, brief })
  if (job.status !== 'running' || !job.leaseUntil || job.leaseUntil.getTime() - now < 30000)
    throw new Conflict('Lease too short')
  if (job.attempt > 3)
    return { status: 'failed', error: 'Step interrupted repeatedly. Check the worker and retry.' }
  switch (stage) {
    case 'intake': {
      const { args: analysis } = proposals.intake.parse(
        await tools.generate(stage, { title, client, brief }),
      )
      const embedding = vectorSchema.parse(await tools.embed(brief))
      return { ...next, stage: 'campaign', analysis, embedding }
    }
    case 'campaign': {
      const analysis = analysisSchema.parse(job.analysis)
      const { args: campaign } = proposals.campaign.parse(
        await tools.generate(stage, { client, title, brief, analysis, priorBriefs: context }),
      )
      return { ...next, stage: 'draft', campaign }
    }
    case 'draft': {
      const campaign = campaignSchema.parse(job.campaign)
      const { args: draft } = proposals.draft.parse(
        await tools.generate(stage, { client, title, brief, campaign }),
      )
      return { stage: 'approval', status: 'review', draft, attempt: 0 }
    }
    case 'dispatch': {
      if (!job.approvedBy || !job.firstDispatch) throw new Error('Approval missing')
      const payload = deliverySchema.parse(job.approved)
      const draft = draftSchema.parse(job.draft)
      if (
        payload.to !== recipient ||
        payload.body !== draft.body ||
        payload.subject !== draft.subject
      )
        throw new Error('Approval mismatch')
      // Refuse a blind resend even after a long outage or manual retry.
      if (now - job.firstDispatch.getTime() >= 23 * 3600_000)
        return {
          status: 'uncertain',
          error:
            'Check the provider log before sending again. The automatic retry window has closed.',
        }
      const key = 'relay/' + z.uuid().parse(job.id)
      const response = z
        .object({ id: z.string().min(1).max(200) })
        .parse(await tools.deliver(payload, key))
      return { status: 'completed', providerId: response.id, attempt: 0 }
    }
    default:
      throw new Error('Human approval required')
  }
}

export async function tick(worker:<T>(fn:(tx:Database)=>Promise<T>)=>Promise<T>, tools: Tools | ((ticket: Claim) => Tools)) {
  const ticket=await worker(async db=>{await db.execute(sql`select relay.heartbeat()`);return claim(db)})
  if (!ticket) return false
  const { job, context } = await worker(tx=>loadJob(tx,ticket))
  const persist=(change:Patch)=>worker(tx=>checkpoint(tx,ticket,change))
  let update: Patch
  try {
    update = await step(job, context, typeof tools === 'function' ? tools(ticket) : tools)
  } catch (error) {
    if (error instanceof Conflict) throw error
    if (error instanceof UncertainDelivery) {
      await persist({
        status: 'uncertain',
        error: 'Gmail delivery could not be confirmed. Check Sent before sending another copy.',
      })
      return true
    }
    if (error instanceof ConnectionError) {
      await persist({ status: 'failed', error: error.message })
      return true
    }
    const retry = job.attempt < 3 && (!(error instanceof ProviderError) || error.retryable)
    const reason =
      error instanceof ProviderError
        ? [401, 403].includes(error.code)
          ? 'Provider denied access. Check the key and permissions in Connections.'
          : error.code === 429
            ? 'Provider quota reached. Check usage and retry later.'
            : 'Provider error (' + error.code + ').'
        : error instanceof z.ZodError
          ? 'Output failed validation.'
          : 'The step could not finish.'
    update = {
      status: retry ? 'backoff' : 'failed',
      error: reason,
      delay: retry ? 10 * 2 ** (job.attempt - 1) : 0,
    }
  }
  // A failed commit must never be interpreted as a failed tool call. The lease will expire.
  await persist(update)
  return true
}
