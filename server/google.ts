import { randomBytes, createHash } from 'node:crypto'
import { z } from 'zod'
import { email, deliverySchema, type Delivery } from '../core/contracts'
import { seal, unseal } from './secrets'
import { ConnectionError } from './connections'

const sendScope = 'https://www.googleapis.com/auth/gmail.send'
const googleSettings = z.object({
  GOOGLE_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
  APP_ORIGIN: z.url().refine((s) => {
    const u = new URL(s)
    return (
      u.origin === s &&
      (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === 'localhost'))
    )
  }),
})
export function gmailAvailable() {
  return googleSettings.safeParse(process.env).success
}
export const oauthCookie = 'relay_google'
const stateSchema = z.strictObject({
  org: z.uuid(),
  uid: z.uuid(),
  expected: z.uuid().nullable(),
  state: z.string().min(32),
  verifier: z.string().min(43),
  expires: z.number(),
})
function redirectUri() {
  return googleSettings.parse(process.env).APP_ORIGIN + '/api/google/callback'
}
export function authorizeGoogle(uid: string, org: string, expected: string | null) {
  if (!gmailAvailable()) throw new ConnectionError('Gmail is unavailable on this installation.')
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const params = new URLSearchParams({
    client_id: googleSettings.parse(process.env).GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    scope: 'openid email ' + sendScope,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent select_account',
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  })
  return {
    url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params,
    cookie: seal('oauth/google', {
      uid,
      org,
      expected,
      verifier,
      state,
      expires: Date.now() + 600000,
    }),
  }
}
export function recoverGoogle(cookie: string, state: string, uid: string) {
  const payload = stateSchema.parse(unseal('oauth/google', cookie))
  if (payload.uid !== uid || state !== payload.state || Date.now() >= payload.expires)
    throw new Error('Expired login')
  return payload
}
const request = {
  signal: () => AbortSignal.timeout(8500),
  redirect: 'error' as const,
  cache: 'no-store' as const,
}
async function token(fields: Record<string, string>) {
  const { GOOGLE_CLIENT_ID: client_id, GOOGLE_CLIENT_SECRET: client_secret } = googleSettings.parse(
    process.env,
  )
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    signal: request.signal(),
    redirect: request.redirect,
    cache: request.cache,
    body: new URLSearchParams({ client_id, client_secret, ...fields }),
  })
  if (!res.ok) throw new ConnectionError('Google access expired. Reconnect Gmail.')
  const body = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(8).optional(),
      scope: z.string().optional(),
    })
    .parse(await res.json())
  if (body.scope && !body.scope.split(' ').includes(sendScope))
    throw new ConnectionError('Allow sending in the Google permission screen.')
  return body
}
async function sender(access: string) {
  const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    signal: request.signal(),
    redirect: request.redirect,
    cache: request.cache,
    headers: { Authorization: 'Bearer ' + access },
  })
  if (!res.ok) throw new ConnectionError('Could not verify the Google account.')
  return z.object({ email, email_verified: z.literal(true) }).parse(await res.json()).email
}
export async function exchange(code: string, verifier: string) {
  const data = await token({
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri(),
    grant_type: 'authorization_code',
  })
  if (!data.refresh_token || !data.scope?.split(' ').includes(sendScope))
    throw new Error('Missing offline permission')
  return {
    provider: 'gmail' as const,
    sender: await sender(data.access_token),
    token: data.refresh_token,
  }
}
export function mime(input: Delivery) {
  const mail = deliverySchema.parse(input)
  // RFC 2047 encoded words are limited to 75 characters, including the UTF-8 prefix.
  const parts: string[] = []
  let part = ''
  for (const character of mail.subject) {
    if (Buffer.byteLength(part + character) > 42) {
      parts.push(part)
      part = ''
    }
    part += character
  }
  parts.push(part)
  const subject = parts
    .map((s) => '=?UTF-8?B?' + Buffer.from(s).toString('base64') + '?=')
    .join('\r\n ')
  const body = Buffer.from(mail.body.replace(/\r?\n/g, '\r\n'))
    .toString('base64')
    .match(/.{1,76}/g)!
    .join('\r\n')
  return [
    'From: ' + mail.from,
    'To: ' + mail.to,
    'Subject: ' + subject,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n')
}
export class UncertainDelivery extends Error {}
export async function gmailSend(input: Delivery, refresh: string, reserve: () => Promise<boolean>) {
  const data = await token({ grant_type: 'refresh_token', refresh_token: refresh })
  if ((await sender(data.access_token)) !== input.from)
    throw new ConnectionError('Gmail address changed. Review the connection.')
  const raw = Buffer.from(mime(input)).toString('base64url')
  if (!(await reserve())) throw new UncertainDelivery()
  try {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + data.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) throw new UncertainDelivery()
    return z.object({ id: z.string().min(1).max(200) }).parse(await res.json())
  } catch {
    throw new UncertainDelivery()
  }
}
