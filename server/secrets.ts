import {Buffer} from 'node:buffer'
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { z } from 'zod'
import { apiKey, choice } from '../core/connections'
import { email } from '../core/contracts'
export const credentials = z.discriminatedUnion('provider', [
  choice.extend({ provider: z.literal('gemini'), key: apiKey }),
  z.strictObject({
    provider: z.literal('gmail'),
    sender: email,
    token: z.string().min(8).max(4096),
  }),
  z.strictObject({ provider: z.literal('resend'), sender: email, key: apiKey }),
])
export type Credentials = z.infer<typeof credentials>
let vaultKey:string
export function setMaster(value:string){vaultKey=z.string().regex(/^[a-f0-9]{64}$/).parse(value)}
function master() {
  const hex = z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .parse(vaultKey)
  return Buffer.from(hex, 'hex')
}
export function seal(scope: string, value: unknown) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', master(), iv)
  cipher.setAAD(Buffer.from('relay/v1/' + scope))
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
}
export function unseal(scope: string, box: string): unknown {
  const raw = Buffer.from(box, 'base64url')
  if (raw.length < 29) throw Error('Invalid secret')
  const decipher = createDecipheriv('aes-256-gcm', master(), raw.subarray(0, 12))
  decipher.setAAD(Buffer.from('relay/v1/' + scope))
  decipher.setAuthTag(raw.subarray(12, 28))
  const value = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()])
  return JSON.parse(value.toString('utf8'))
}
