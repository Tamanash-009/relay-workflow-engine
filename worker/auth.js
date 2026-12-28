// Supabase public client configuration (not a privileged secret).
const cookieNames={access:'__Host-relay-access',refresh:'__Host-relay-refresh'}
const cookies=req=>Object.fromEntries((req.headers.get('cookie')||'').split(/;\s*/).map(x=>{const i=x.indexOf('=');return i>0?[x.slice(0,i),x.slice(i+1)]:['','']}))
const authFetch=(env,path,body,token,method='POST')=>fetch(env.SUPABASE_URL.replace(/\/$/,'')+'/auth/v1'+path,{method,headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(12000)})
const safeCookie=(name,value,age)=>name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age
function sessionResponse(tokens){
 if(!tokens||typeof tokens.access_token!=='string'||typeof tokens.refresh_token!=='string'||!(/^[\w.-]+$/.test(tokens.access_token)&&/^[\w.-]+$/.test(tokens.refresh_token)))return error('Invalid session response',503)
 const r=respond(JSON.stringify({success:true}))
 r.headers.append('Set-Cookie',safeCookie(cookieNames.access,tokens.access_token,Math.max(1,Math.min(Number(tokens.expires_in)||3600,3600))))
 r.headers.append('Set-Cookie',safeCookie(cookieNames.refresh,tokens.refresh_token,604800))
 return r
}
function clearSession(){
 const r=respond(JSON.stringify({success:true}))
 for(const name of Object.values(cookieNames))r.headers.append('Set-Cookie',safeCookie(name,'',0))
 return r
}
async function nativeIdentity(req,env){
 const token=cookies(req)[cookieNames.access]
 if(!token)return null
 const response=await authFetch(env,'/user',undefined,token,'GET')
 if(!response.ok)return null
 const user=await response.json()
 if(typeof user.id!=='string'||typeof user.email!=='string'||!user.email_confirmed_at)return null
 return {subject:user.id,email:user.email,native:true}
}
function sameOrigin(req,url){return req.headers.get('origin')===url.origin&&req.headers.get('x-relay-request')==='1'&&req.headers.get('content-type')?.startsWith('application/json')}
async function authRoute(req,url,env){
 if(!sameOrigin(req,url))return error('Access denied',403)
 if(!env.SUPABASE_URL||!env.SUPABASE_PUBLISHABLE_KEY)return error('Authentication service is not configured.',503)
 try{
  const action=url.pathname.slice('/api/auth/'.length)
  const jar=cookies(req)
  if(action==='logout'){
   if(jar[cookieNames.access])try{await authFetch(env,'/logout?scope=local',{},jar[cookieNames.access])}catch{}
   return clearSession()
  }
  if(action==='refresh'){
   if(!jar[cookieNames.refresh])return error('Sign in required',401)
   const r=await authFetch(env,'/token?grant_type=refresh_token',{refresh_token:jar[cookieNames.refresh]})
   if(!r.ok){if(r.status===429||r.status>=500)return error('Session service unavailable. Try again.',503);const out=clearSession();return new Response(JSON.stringify({error:'Sign in required'}),{status:401,headers:out.headers})}
   return sessionResponse(await r.json())
  }
  if(!['signup','login','recover','reset','resend'].includes(action))return error('Not found',404)
  const raw=await req.text()
  if(raw.length>4096)return error('Request too large',413)
  const data=JSON.parse(raw)
  if(action==='recover'||action==='resend'){
   if(typeof data.email!=='string'||data.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))return error('Enter a valid email address.',400)
   const recover=action==='recover'
   const r=await authFetch(env,(recover?'/recover':'/resend')+'?redirect_to='+encodeURIComponent(url.origin+(recover?'/auth?mode=reset':'/auth')),{email:data.email.trim().toLowerCase(),...(recover?{}:{type:'signup'})})
   if(r.status===429)return error('Too many requests. Try again later.',429)
   if(!r.ok){
    const issue=await r.json().catch(()=>({}))
    const code=issue.error_code||issue.code
    if(code==='email_address_not_authorized'||code==='email_provider_disabled'||r.status>=500)return error('Email delivery is unavailable. Contact the administrator or try again later.',503)
   }
   return respond(JSON.stringify({success:true}))
  }
  if(action==='reset'){
   if(typeof data.token!=='string'||data.token.length>4096||!/^[\w.-]+$/.test(data.token)||typeof data.password!=='string'||data.password.length<8||data.password.length>128)return error('Invalid or expired recovery request.',400)
   const r=await authFetch(env,'/user',{password:data.password},data.token,'PUT')
   if(!r.ok)return error('Password reset failed. Request a fresh recovery link or choose a stronger password.',400)
   try{await authFetch(env,'/logout?scope=global',{},data.token)}catch{}
   return clearSession()
  }
  if(typeof data.email!=='string'||data.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)||typeof data.password!=='string'||data.password.length<8||data.password.length>128)return error('Enter a valid email and a password of at least 8 characters.',400)
  const r=await authFetch(env,action==='signup'?'/signup?redirect_to='+encodeURIComponent(url.origin+'/auth'):'/token?grant_type=password',{email:data.email.trim().toLowerCase(),password:data.password})
  if(!r.ok){
   const issue=await r.json().catch(()=>({}))
   const code=issue.error_code||issue.code
   if(code==='email_address_not_authorized')return error('Email registration is restricted by the email provider. Contact the administrator.',403)
   if(code==='email_not_confirmed')return error('Verify the confirmation email before signing in.',403)
   if(r.status>=500)return error('Authentication service unavailable. Please try again.',503)
   return error(r.status===429?'Too many attempts. Wait and try again.':action==='signup'?'Unable to register. Check your email and password or sign in.':'Sign-in failed. Verify your email and check your password.',r.status===429?429:400)
  }
  const result=await r.json()
  if(result.access_token&&result.refresh_token)return sessionResponse(result)
  return respond(JSON.stringify({success:true,confirmation:true}))
 }catch{return error('Authentication service unavailable. Try again.',503)}
}
