import worker from '../worker/index.js'
const allowed = new Set(['/','/auth','/console.js','/console.css','/icon.svg','/workflow.svg','/licenses','/api/health','/api/relay','/api/auth/signup','/api/auth/login','/api/auth/logout','/api/auth/refresh','/api/auth/recover','/api/auth/reset','/api/auth/resend'])
export function createHandler(env) {
 return async function handle(request) {
  const url = new URL(request.url)
  // Rewrites may expose either original pathname or the function destination.
  if (url.pathname === '/api/index') {
   const path = url.searchParams.get('__relay_route')
   if (!path || !allowed.has(path)) return Response.json({error:'Not found'},{status:404})
   url.pathname=path
  }
  url.searchParams.delete('__relay_route')
  if (!allowed.has(url.pathname)) return Response.json({error:'Not found'},{status:404})
  const headers = new Headers(request.headers)
  // Never accept platform-derived identity from a public header on Vercel.
  headers.delete('oai-authenticated-user-id')
  headers.delete('oai-authenticated-user-email')
  const options = {method:request.method,headers,redirect:'manual',...(request.body?{body:request.body,duplex:'half'}:{})}
  return worker.fetch(new Request(url,options),env)
 }
}
export default {fetch:createHandler({
 SUPABASE_URL:process.env.SUPABASE_URL,
 SUPABASE_PUBLISHABLE_KEY:process.env.SUPABASE_PUBLISHABLE_KEY,
 RELAY_ENDPOINT:process.env.RELAY_ENDPOINT,
 RELAY_GATEWAY:process.env.RELAY_GATEWAY,
})}
