const security={
 'x-content-type-options':'nosniff','referrer-policy':'no-referrer',
 'permissions-policy':'camera=(), microphone=(), geolocation=()',
 'content-security-policy':"default-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'self'; object-src 'none'; frame-ancestors 'none'",
 'cache-control':'private, no-store'
}
const respond=(body,status=200,type='application/json')=>new Response(body,{status,headers:{...security,'content-type':type+'; charset=utf-8'}})
const error=(message,code)=>respond(JSON.stringify({error:message}),code)
export default {
 async fetch(req,env){
  const url=new URL(req.url)
  const jar=cookies(req)
  const hasNative=Boolean(jar[cookieNames.access]||jar[cookieNames.refresh])
  if(req.method==='POST'&&url.pathname.startsWith('/api/auth/'))return authRoute(req,url,env)
  if(req.method==='GET'&&url.pathname==='/auth')return respond(assets['/'][0],200,'text/html')
  if(req.method==='GET'&&url.pathname==='/'&&!hasNative)return respond(welcome,200,'text/html')
  const isHealth=url.pathname==='/api/health'
  if(req.method==='GET'&&Object.hasOwn(assets,url.pathname)){
    const [value,mime]=assets[url.pathname]
    return respond(value,200,mime)
  }
  if(!(isHealth&&req.method==='GET')&&!(url.pathname==='/api/relay'&&req.method==='POST'))return error('Not found',404)
  if(!env.RELAY_GATEWAY||!env.RELAY_ENDPOINT)return error('Service unavailable',503)
  let packet={}
  if(!isHealth){
    if(!sameOrigin(req,url))return error('Access denied',403)
    let identity
    try{identity=hasNative?await nativeIdentity(req,env):null}catch{return error('Authentication unavailable',503)}
    if(!identity)return error('Sign in required',401)
    if(Number(req.headers.get('content-length')||0)>65536)return error('Request too large',413)
    try{
      const raw=await req.text()
      if(raw.length>65536)return error('Request too large',413)
      const {method,data}=JSON.parse(raw)
      packet={method,data,...identity}
    }catch{return error('Invalid request',400)}
  }
  try{
   const upstream=await fetch(env.RELAY_ENDPOINT+(isHealth?'/health':'/api'),{method:'POST',headers:{'Content-Type':'application/json','X-Relay-Token':env.RELAY_GATEWAY},body:JSON.stringify(packet),redirect:'error',signal:AbortSignal.timeout(26000)})
   if(upstream.status>=500&& !isHealth)return error('Unable to reach the workspace. Please try again.',503)
   if(upstream.status===401)return error('Service configuration error',503)
   const data=await upstream.json()
   return respond(JSON.stringify(data),upstream.status)
  }catch{return error('Unable to reach Relay',503)}
 }
}
