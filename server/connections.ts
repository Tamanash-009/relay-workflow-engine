import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { type Claim, type Database, withUser } from './store'
import { type Credentials, credentials, seal, unseal } from './secrets'
import { type Catalog, modelId, apiKey } from '../core/connections'

export class ConnectionError extends Error {}
export async function assertOwner(db: Database, uid: string, org: string) {
  await withUser(db, uid, async (tx) => {
    const [row] = await tx
      .select({ role: sql<string>`relay.access(${z.uuid().parse(org)})` })
      .from(sql`(values(1)) as x(n)`)
    if (row?.role !== 'owner')
      throw new ConnectionError('Only a workspace owner can change connections.')
  })
}
export async function storeConnection(
  db: Database,
  uid: string,
  org: string,
  expected: string | null,
  input: Credentials | 'ai' | 'mail',
) {
  const value = typeof input === 'string' ? null : credentials.parse(input)
  const slot = typeof input === 'string' ? input : input.provider === 'gemini' ? 'ai' : 'mail'
  const rev = crypto.randomUUID()
  const box = value ? seal(org + '/' + value.provider + '/' + rev, value) : null
  const sender = value && 'sender' in value ? value.sender : null
  const model = value?.provider === 'gemini' ? value.model : null
  const embedding = value?.provider === 'gemini' ? value.embedding : null
  await withUser(db, uid, async (tx) => {
    await tx.execute(
      sql`select relay.set_connection(${z.uuid().parse(org)},${slot},${z.uuid().nullable().parse(expected)},${value?.provider ?? null},${rev},${box},${sender},${model},${embedding})`,
    )
  })
  return rev
}
export async function leasedCredential(db: Database, ticket: Claim) {
  const [row] = await db
    .select({
      value: sql<unknown>`relay.leased_connection(${ticket.tenant},${ticket.job},${ticket.token})`,
    })
    .from(sql`(values(1)) as x(n)`)
  if (!row?.value)
    throw new ConnectionError(
      'Connection removed or changed. Ask the workspace owner to check Connections.',
    )
  const c = z
    .strictObject({
      provider: z.enum(['gemini', 'gmail', 'resend']),
      revision: z.uuid(),
      ciphertext: z.string(),
    })
    .parse(row.value)
  try {
    const clear = credentials.parse(
      unseal(ticket.tenant + '/' + c.provider + '/' + c.revision, c.ciphertext),
    )
    if (clear.provider !== c.provider) throw Error()
    return clear
  } catch {
    throw new ConnectionError('Connection unavailable. Ask the workspace owner to reconnect.')
  }
}
const modelList = z.object({
  models: z.array(
    z.object({ name: z.string(), supportedGenerationMethods: z.array(z.string()).optional() }),
  ),
  nextPageToken: z.string().optional(),
})
export async function discoverModels(key: string): Promise<Catalog> {
  const headers = { 'x-goog-api-key': apiKey.parse(key) }
  const models = new Set<string>(),
    embeddings = new Set<string>()
  let page: string | undefined
  const signal = AbortSignal.timeout(12000)
  for (let n = 0; n < 8; n++) {
    const url = new URL('https://generativelanguage.googleapis.com/v1beta/models')
    url.searchParams.set('pageSize', '1000')
    if (page) url.searchParams.set('pageToken', page)
    const response = await fetch(url, { headers, signal, redirect: 'error', cache: 'no-store' })
    if (!response.ok)
      throw new ConnectionError(
        [400, 401, 403].includes(response.status)
          ? 'Google rejected this key. Check API access and key restrictions.'
          : 'Google could not list models right now. Try again later.',
      )
    const body = modelList.parse(await response.json())
    for (const entry of body.models) {
      const id = entry.name.replace(/^models\//, '')
      if (!modelId.safeParse(id).success) continue
      if (entry.supportedGenerationMethods?.includes('embedContent') && /embedding/.test(id))
        embeddings.add(id)
      if (
        entry.supportedGenerationMethods?.includes('generateContent') &&
        !/audio|image|robotics|computer-use|live|tts|embedding|research|video|vision|customtools/i.test(
          id,
        )
      )
        models.add(id)
    }
    page = body.nextPageToken
    if (!page) break
  }
  if (!models.size || !embeddings.size)
    throw new ConnectionError('This key needs both Gemini text generation and embedding access.')
  return { models: [...models].sort(), embeddings: [...embeddings].sort() }
}
export async function checkResend(key: string, sender: string) {
  const res = await fetch('https://api.resend.com/domains', {
    headers: { Authorization: 'Bearer ' + apiKey.parse(key) },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  })
  if (!res.ok) {
    const failure = z.object({ name: z.string(), message: z.string() }).safeParse(await res.json())
    if (
      res.status === 403 &&
      failure.success &&
      failure.data.name === 'restricted_api_key' &&
      /only send emails/i.test(failure.data.message)
    )
      return
    throw new ConnectionError(
      'Resend rejected the key or is unavailable. Check the key and try again.',
    )
  }
  const domains = z
    .object({ data: z.array(z.object({ name: z.string(), status: z.string() })) })
    .parse(await res.json())
  const domain = sender.split('@')[1].toLowerCase()
  if (!domains.data.some((d) => d.name.toLowerCase() === domain && d.status === 'verified'))
    throw new ConnectionError('A verified sending domain is required. Check the address in Resend.')
}
export async function reserveGmail(db: Database, c: Claim) {
  const [result] = await db
    .select({ reserved: sql<boolean>`relay.reserve_gmail(${c.tenant},${c.job},${c.token})` })
    .from(sql`(values(1)) as x(n)`)
  return result?.reserved === true
}

// Resolve against this key's actual catalog. Do not silently choose a preview or a Pro model.
export function recommended(catalog: Catalog) {
  const stable = (id: string) => !/preview|experimental|latest|exp-|beta/i.test(id)
  const recent = (a: string, b: string) => b.localeCompare(a, 'en', { numeric: true })
  const model = catalog.models
    .filter((id) => stable(id) && /^gemini-[0-9.]+-flash(?:-lite)?(?:-\d+)?$/.test(id))
    .sort(recent)[0]
  const embedding = catalog.embeddings.filter(stable).sort(recent)[0]
  return model && embedding ? { model, embedding } : undefined
}
