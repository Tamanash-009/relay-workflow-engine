import {drizzle} from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import {sql} from 'drizzle-orm'
import {createHash,timingSafeEqual} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {z} from 'zod'
import {type Database,mutate,Conflict,readWorkspaces} from '../server/store'
import {commandSchema,email,workspaceName} from '../core/contracts'
import {connectionRequest} from '../core/connections'
import {createWorkspace,team,manage,online,limiter,accept} from '../server/access'
import {assertOwner,ConnectionError,storeConnection,discoverModels,checkResend,recommended,leasedCredential} from '../server/connections'
import {providers} from '../server/providers'
import {tick} from '../server/engine'
import {setMaster} from '../server/secrets'

const pool=postgres(Deno.env.get('SUPABASE_DB_URL')!,{max:2,prepare:false,connect_timeout:7,idle_timeout:15,onnotice:()=>{}})
const db=drizzle(pool)
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}})
function asRole<T>(role:'web'|'worker',task:(tx:Database)=>Promise<T>){
 return db.transaction(async tx=>{
   await tx.execute(role==='web'?sql`set local role relay_web`:sql`set local role relay_worker`)
   return task(tx)
 })
}
function web<T>(fn:(tx:Database)=>Promise<T>){return asRole('web',fn)}
function worker<T>(fn:(tx:Database)=>Promise<T>){return asRole('worker',fn)}
const digest=(value:string)=>createHash('sha256').update(value).digest('hex')
async function authorized(req:Request,job:boolean){
 const key=req.headers.get('x-relay-token')||''
 if(!/^[a-f0-9]{64}$/.test(key))return false
 const actual=digest(key)
 let gateway:'worker'|'site'|'vercel'='worker'
 if(job){
  const [ticket]=await pool`delete from relay.tick_tickets where digest=${actual} and expires>clock_timestamp() returning 1 as ok`
  if(!ticket)return false
 }else{
  const rows=await pool`select name,decrypted_secret as value from vault.decrypted_secrets where name in ('relay_site_digest','relay_vercel_digest')`
  const row=rows.find(r=>typeof r.value==='string'&&/^[a-f0-9]{64}$/.test(r.value)&&timingSafeEqual(Buffer.from(actual),Buffer.from(r.value)))
  if(!row)return false
  gateway=row.name==='relay_vercel_digest'?'vercel':'site'
 }
 const [master]=await pool`select decrypted_secret as value from vault.decrypted_secrets where name='relay_master_v1'`
 setMaster(master.value)
 return gateway
}
const packet=z.strictObject({method:z.enum(['list','createWorkspace','roster','updateAccess','connect','execute']),subject:z.string().min(1).max(256),email:email,native:z.boolean().optional(),data:z.unknown().optional()})
async function api(request:Request,nativeOnly=false){
 const raw=await request.text()
 if(raw.length>65536)return reply({error:'Request too large.'},413)
 const body=packet.parse(JSON.parse(raw))
 if(nativeOnly&&!body.native)return reply({error:'Verified Supabase identity required.'},403)
 const addr=body.email.toLowerCase()
 let uid:string
 if(body.native){
  const [native]=await pool`select id from auth.users where id=${z.uuid().parse(body.subject)} and lower(email)=${addr} and email_confirmed_at is not null`
  if(!native)return reply({error:'Verify your email and sign in again.'},403)
  uid=native.id
 }else{
  const subject=digest('relay-site-v1/'+body.subject)
  const [profile]=await pool`insert into relay.site_profiles(subject,email) values (${subject},${addr}) on conflict(subject) do update set email=excluded.email returning id`
  uid=z.uuid().parse(profile.id)
 }
 if(body.method==='createWorkspace'){
   const name=workspaceName.parse(body.data)
   if(!await web(tx=>limiter(tx,'create:'+uid,10,3600)))return reply({error:'Workspace creation limit reached. Try later.'},429)
   return reply({id:await web(tx=>createWorkspace(tx,uid,name))})
 }
 switch(body.method){
  case 'list': return reply({user:addr,native:!!body.native,spaces:await web(async tx=>{await accept(tx,uid);return readWorkspaces(tx,uid,addr,body.data as any)})})
  case 'roster': return reply({members:await web(tx=>team(tx,uid,z.uuid().parse(body.data)))})
  case 'updateAccess': await web(tx=>manage(tx,uid,body.data));return reply({})
  case 'execute':{
    const input=commandSchema.parse(body.data)
    if(['create','retry','approve'].includes(input.action)&&!await web(online))return reply({error:'The worker has not checked in. Try again shortly.'})
    return reply({id:await web(tx=>mutate(tx,uid,input))})
  }
  case 'connect':{
    const c=connectionRequest.parse(body.data)
    await web(tx=>assertOwner(tx,uid,c.org))
    if(c.action==='remove'){await web(tx=>storeConnection(tx,uid,c.org,c.expected,c.slot));return reply({success:true})}
    if(!await web(tx=>limiter(tx,'connect:'+uid,25,600)))return reply({error:'Too many attempts. Try again in a few minutes.'})
    if(c.action==='gmail')return reply({error:'Gmail requires Google OAuth on this deployment. Use Resend or export the draft.'})
    if(c.action==='gemini'){
      const catalog=await discoverModels(c.key)
      const choice=c.choice??recommended(catalog)
      if(c.browse||!choice)return reply({catalog})
      if(!catalog.models.includes(choice.model)||!catalog.embeddings.includes(choice.embedding))return reply({error:'Check the selected models.'})
      await web(tx=>storeConnection(tx,uid,c.org,c.expected,{provider:'gemini',key:c.key,...choice}))
    }else{
      await checkResend(c.key,c.sender)
      await web(tx=>storeConnection(tx,uid,c.org,c.expected,{provider:'resend',sender:c.sender,key:c.key}))
    }
    return reply({success:true})
  }
 }
 return reply({error:'Invalid operation.'},400)
}
Deno.serve(async request=>{
 try{
  const path=new URL(request.url).pathname.split('/').pop()
  if(request.method!=='POST'||!['tick','health','api'].includes(path??''))return reply({error:'Not found'},404)
  const gateway=await authorized(request,path==='tick')
  if(!gateway)return reply({error:'Unauthorized'},401)
  if(path==='health'){
    const ready=await web(online)
    return reply({service:'relay',ready},ready?200:503)
  }
  if(path==='tick'){
    const worked=await tick(worker,ticket=>providers(()=>worker(tx=>leasedCredential(tx,ticket)),async()=>false))
    return reply({worked})
  }
  return await api(request,gateway==='vercel')
 }catch(e){
  if(e instanceof z.ZodError||e instanceof SyntaxError)return reply({error:'Check your input and permissions.'},400)
  if(e instanceof Conflict||e instanceof ConnectionError)return reply({error:e.message},409)
  const code=(e as any)?.cause?.code??(e as any)?.code
  console.error('Relay request failed',typeof code==='string'&&/^[A-Z0-9_]{1,30}$/.test(code)?code:'UNAVAILABLE')
  return reply({error:'Unable to complete that request. Check the workspace and your permissions.'},503)
 }
})
