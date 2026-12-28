import React from 'react'
import {createRoot} from 'react-dom/client'
import {Dashboard,Logo,type Api} from './dashboard'
import type {Workspace} from '../core/contracts'
const headers={'Content-Type':'application/json','X-Relay-Request':'1'}
async function auth(action:string,data:unknown={}){
 const response=await fetch('/api/auth/'+action,{method:'POST',headers,body:JSON.stringify(data),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)})
 return {response,body:await response.json()}
}
let refresh:Promise<boolean>|null=null
function renew(){
 if(!refresh)refresh=auth('refresh').then(r=>r.response.ok).catch(()=>false).finally(()=>{refresh=null})
 return refresh
}
async function request(method:string,data?:unknown,retried=false){
 const response=await fetch('/api/relay',{method:'POST',headers:{'Content-Type':'application/json','X-Relay-Request':'1'},body:JSON.stringify({method,data}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)})
 if(response.status===401){if(!retried&&await renew())return request(method,data,true);throw new Error('Sign in to access this workspace.')}
 const body=await response.json()
 if(!response.ok&&(!body.error||method==='list'))throw new Error('Workspace unavailable.')
 return body
}
const api:Api={
 list:async (args)=>(await request('list',args)).spaces,
 execute:args=>request('execute',args),
 createWorkspace:name=>request('createWorkspace',name),
 roster:org=>request('roster',org),
 updateAccess:args=>request('updateAccess',args),
 connect:args=>request('connect',args),
 logout:async()=>{await auth('logout');location.assign('/auth')}
}
function AuthPage(){
 const [recoveryToken]=React.useState(()=>{const fragment=new URLSearchParams(location.hash.slice(1));return fragment.get('type')==='recovery'?fragment.get('access_token')||'':''})
 const [mode,setMode]=React.useState(recoveryToken?'reset':new URLSearchParams(location.search).get('mode')==='signup'?'signup':'login')
 const [email,setEmail]=React.useState('')
 const [password,setPassword]=React.useState('')
 const [busy,setBusy]=React.useState(false)
 const [message,setMessage]=React.useState(()=>{const fragment=new URLSearchParams(location.hash.slice(1));return fragment.has('error')?'The email link could not be completed. Request a new link and try again.':fragment.get('type')==='signup'?'Confirmation link opened. Sign in to continue.':''})
 React.useEffect(()=>{if(location.hash)history.replaceState(null,'',location.pathname+location.search)},[])
 function switchMode(next:string){setMode(next);setMessage('');setPassword('')}
 async function submit(e:React.FormEvent){
  e.preventDefault();setBusy(true);setMessage('')
  try{
   const {response,body}=await auth(mode,mode==='reset'?{password,token:recoveryToken}:(mode==='recover'||mode==='resend')?{email}:{email,password})
   if(!response.ok){setMessage(body.error||'Unable to continue.');return}
   if(mode==='recover'||mode==='resend'){setMessage(mode==='recover'?'If the address is registered, check your inbox for a recovery link.':'If a registration is awaiting confirmation, check your inbox and spam folder for a new link.');return}
   if(mode==='reset'){switchMode('login');setMessage('Password updated. Sign in with the new password.');return}
   if(body.confirmation){switchMode('login');setMessage('Check your email for the confirmation link, then return here to sign in.');return}
   location.assign('/')
  }catch{setMessage('Connection failed. Try again.')}finally{setBusy(false)}
 }
 const heading=mode==='signup'?'Create your account':mode==='recover'?'Recover your account':mode==='reset'?'Choose a new password':mode==='resend'?'Resend confirmation':'Sign in to Relay'
 return <div className="screen signIn"><section className="panel authBox"><Logo/><h1>{heading}</h1><form onSubmit={submit}>
  {mode!=='reset'&&<label>Email address<input required type="email" autoComplete="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></label>}
  {mode!=='recover'&&mode!=='resend'&&<label>{mode==='reset'?'New password':'Password'}<input required type="password" autoComplete={mode==='signup'||mode==='reset'?'new-password':'current-password'} minLength={8} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/></label>}
  <button className="primary" disabled={busy}>{busy?'Please wait…':mode==='signup'?'Create account':mode==='recover'?'Send recovery link':mode==='reset'?'Update password':mode==='resend'?'Send confirmation link':'Sign in'}</button>
 </form>{message&&<p role="status">{message}</p>}
 {mode==='login'?<><button type="button" className="outline" onClick={()=>switchMode('signup')}>New to Relay? Create an account</button><button type="button" className="outline" onClick={()=>switchMode('recover')}>Forgot password?</button><button type="button" className="outline" onClick={()=>switchMode('resend')}>Resend confirmation email</button></>:<button type="button" className="outline" onClick={()=>switchMode('login')}>Back to sign in</button>}<a href="/">Back to home</a></section></div>
}
function App(){
 const [session,set]=React.useState<{user:string,spaces:Workspace[],native?:boolean}|null>(null)
 const [message,warn]=React.useState('')
 const load=async()=>{
  warn('')
  try{
    const result=await request('list')
    if(typeof result.user!=='string'||!Array.isArray(result.spaces))throw Error()
    set(result)
  }catch(error){
    warn(error instanceof Error && error.message.startsWith('Sign in')?error.message:'Relay could not reach your workspace. Check the connection and try again.')
  }
 }
 React.useEffect(()=>{void load()},[])
 if(session)return <Dashboard api={session.native?{...api,logout:async()=>{await auth('logout');location.assign('/auth')}}:api} initial={session.spaces} user={session.user} gmail={false}/>
 return <div className="screen signIn"><section className="panel authBox"><Logo/><p role="status">{message||'Opening your workspace…'}</p>{message&&(message.startsWith('Sign in')?<a className="primary entry" target="_top" href="/auth">Sign in</a>:<button className="outline" onClick={load}>Try again</button>)}</section></div>
}
createRoot(document.getElementById('app')!).render(location.pathname==='/auth'?<AuthPage/>:<App/>)
