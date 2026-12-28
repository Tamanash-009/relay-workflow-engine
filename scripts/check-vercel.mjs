import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHandler} from '../api/index.js'
import {randomBytes} from 'node:crypto'
const origin='https://relay.example.test'
const env={RELAY_GATEWAY:randomBytes(32).toString('hex'),RELAY_ENDPOINT:'https://backend.test/functions/v1/relay-api',SUPABASE_URL:'https://backend.test',SUPABASE_PUBLISHABLE_KEY:'test-publishable'}
const handle=createHandler(env)
const get=(path,headers={})=>handle(new Request(origin+path,{headers}))
const headers={origin,'content-type':'application/json','x-relay-request':'1'}
const post=(path,body={},extra={})=>handle(new Request(origin+path,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)}))
for(const path of ['/','/auth','/console.js','/console.css','/icon.svg','/workflow.svg','/licenses']){
 const res=await get(path)
 assert.equal(res.status,200,path)
 assert.equal(res.headers.get('cache-control'),'private, no-store')
 const body=await res.text()
 assert.ok(body.length>40,path)
 assert.equal(body.includes(env.RELAY_GATEWAY),false)
 assert.doesNotMatch(body,/Continue with ChatGPT|signin-with-chatgpt/)
}
assert.equal((await get('/api/index?__relay_route=%2Fauth')).status,200)
assert.equal((await get('/api/index?__relay_route=%2Fprivate')).status,404)
assert.equal((await get('/unexpected')).status,404)
const manifest=JSON.parse(fs.readFileSync(new URL('../public/manifest.webmanifest',import.meta.url),'utf8'))
assert.equal(manifest.display,'standalone')
assert.equal(manifest.start_url,'/')
for(const icon of manifest.icons)assert.ok(fs.statSync(new URL('../public'+icon.src,import.meta.url)).size>100)
for(const path of ['/','/auth'])assert.match(await (await get(path)).text(),/rel="manifest" href="\/manifest.webmanifest"/)
const spoof={'oai-authenticated-user-id':'forged-id','oai-authenticated-user-email':'forged@example.test'}
assert.equal((await post('/api/relay',{method:'list'},spoof)).status,401)
assert.match(await (await get('/',spoof)).text(),/Create free account/)
assert.equal((await post('/api/auth/login',{email:'user@example.test',password:'example-password'},{origin:'https://other.test'})).status,403)
assert.equal((await post('/api/auth/login',{email:'bad',password:'short'})).status,400)
const upstream=[]
const original=globalThis.fetch
globalThis.fetch=async(url,options)=>{
 const path=new URL(url).pathname
 const body=options.body?JSON.parse(options.body):{}
 if(path==='/auth/v1/user'&&options.method==='GET'){
  assert.equal(options.headers.Authorization,'Bearer signed-test-token')
  return Response.json({id:'11111111-1111-4111-8111-111111111111',email:'native@example.test',email_confirmed_at:'2026-12-28'})
 }
 if(path==='/auth/v1/token'){
  assert.equal(options.headers.apikey,env.SUPABASE_PUBLISHABLE_KEY)
  return Response.json({access_token:'signed-test-token',refresh_token:'refresh-test-token',expires_in:3600})
 }
 if(path==='/auth/v1/signup')return Response.json({user:{id:'example'}})
 if(path==='/auth/v1/recover'||path==='/auth/v1/resend'){
  if(body.email==='restricted@example.test')return Response.json({error_code:'email_address_not_authorized'},{status:403})
  if(path.endsWith('/resend'))assert.equal(body.type,'signup')
  assert.ok(new URL(url).searchParams.get('redirect_to').startsWith(origin+'/auth'))
  return Response.json({})
 }
 if(path==='/auth/v1/user'&&options.method==='PUT'){
  assert.equal(options.headers.Authorization,'Bearer recovery-test-token')
  assert.equal(body.password,'synthetic-new-password')
  return Response.json({})
 }
 if(path==='/auth/v1/logout')return Response.json({})
 assert.equal(options.headers['X-Relay-Token'],env.RELAY_GATEWAY)
 upstream.push({path,body})
 return Response.json(path.endsWith('/health')?{ready:true}:{spaces:[],user:'native@example.test',native:true})
}
try{
 const signup=await post('/api/auth/signup',{email:'native@example.test',password:'test-password'})
 assert.equal(signup.status,200)
 assert.equal((await signup.json()).confirmation,true)
 const login=await post('/api/index?__relay_route=%2Fapi%2Fauth%2Flogin',{email:'native@example.test',password:'test-password'})
 assert.equal(login.status,200)
 assert.equal(login.headers.getSetCookie().length,2)
 assert.match(login.headers.getSetCookie()[0],/__Host-relay-access=signed-test-token; Path=\/; Secure; HttpOnly; SameSite=Lax/)
 const cookie='__Host-relay-access=signed-test-token; __Host-relay-refresh=refresh-test-token'
 const result=await post('/api/relay',{method:'list',subject:'forged',email:'forged@example.test'},{cookie,...spoof})
 assert.equal(result.status,200)
 assert.deepEqual(upstream[0].body,{method:'list',subject:'11111111-1111-4111-8111-111111111111',email:'native@example.test',native:true})
 assert.equal((await post('/api/auth/refresh',{},{cookie})).status,200)
 assert.equal((await post('/api/auth/recover',{email:'native@example.test'})).status,200)
 assert.equal((await post('/api/auth/resend',{email:'native@example.test'})).status,200)
 assert.equal((await post('/api/auth/resend',{email:'restricted@example.test'})).status,503)
 assert.equal((await post('/api/auth/recover',{email:'restricted@example.test'})).status,503)
 assert.equal((await post('/api/auth/resend',{email:'native@example.test'},{origin:'https://other.test'})).status,403)
 const reset=await post('/api/auth/reset',{token:'recovery-test-token',password:'synthetic-new-password'})
 assert.equal(reset.status,200)
 assert.match(reset.headers.getSetCookie()[0],/Max-Age=0/)
 const logout=await post('/api/auth/logout',{},{cookie})
 assert.equal(logout.status,200)
 assert.match(logout.headers.getSetCookie()[1],/Max-Age=0/)
 assert.deepEqual(await (await get('/api/health')).json(),{ready:true})
}finally{globalThis.fetch=original}
console.log('PASS: routes, host impersonation rejection, CSRF, native identity, cookies, signup, resend, restricted email delivery, refresh, recovery, logout and gateway forwarding (mock provider).')
