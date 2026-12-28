'use client'
import React from 'react'
import { useEffect, useState, useRef } from 'react'
import {
  PanelLeft,
  Plug,
  Plus,
  Search,
  ChevronsUpDown,
  Workflow,
  Inbox,
  History,
  Layers3,
  LogOut,
  Building2,
  ChevronRight,
  Check,
  AlertCircle,
  Menu,
  FolderOpen,
} from 'lucide-react'
import {
  canWrite,
  commandSchema,
  type Run,
  type Workspace,
  type Command,
  type Brief,
  type PageRequest,
} from '../core/contracts'
import { Connections } from './connections'
import type { ConnectionApi } from '../core/connections'
import { WorkspaceForm, Team, type TeamApi } from './team'
import { RunView, Modal, Mark, Status, CopyButton, dateLabel, timeLabel, icons } from './parts'

export type Api = TeamApi &
  ConnectionApi & {
    list: (request?: PageRequest) => Promise<Workspace[]>
    execute: (c: Command) => Promise<{ id?: string; error?: string }>
    logout: () => Promise<void>
  }
const views = { Workflows: Workflow, Approvals: Inbox, Campaigns: Layers3, 'Activity log': History }
type View = keyof typeof views
function NewRun({
  submit,
  busy,
  close,
}: {
  submit: (b: Brief, requestKey: string) => void
  busy: boolean
  close: () => void
}) {
  const [requestKey] = useState(() => crypto.randomUUID())
  const [form, set] = useState<Brief>({ title: '', client: '', brief: '', recipient: '' })
  const change =
    (k: keyof Brief) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      set({ ...form, [k]: e.target.value })
  return (
    <Modal title="New workflow run" close={close}>
      <p>
        Agents will prepare a campaign and a client email. A reviewer must approve the email before
        dispatch.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit(form, requestKey)
        }}
      >
        <label>
          Run name
          <input autoFocus maxLength={80} required value={form.title} onChange={change('title')} />
        </label>
        <label>
          Client
          <input maxLength={70} required value={form.client} onChange={change('client')} />
        </label>
        <label>
          Recipient email
          <input
            maxLength={254}
            type="email"
            required
            value={form.recipient}
            onChange={change('recipient')}
          />
        </label>
        <label>
          Campaign brief
          <textarea
            placeholder="Describe the audience, objective, channels and key dates…"
            rows={5}
            required
            minLength={20}
            maxLength={6000}
            value={form.brief}
            onChange={change('brief')}
          />
        </label>
        <div className="formActions">
          <button className="outline" type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            Start run
          </button>
        </div>
      </form>
    </Modal>
  )
}
export function Dashboard({
  api,
  initial,
  user,
  gmail,
}: {
  api: Api
  initial: Workspace[]
  user: string
  gmail: boolean
}) {
  const [spaces, setSpaces] = useState<Workspace[]>(initial)
  const [org, setOrg] = useState(''),
    [selected, setSelected] = useState<string | null>(null)
  const [showPlan, plan] = useState(false)
  const [view, setView] = useState<View | 'Connections'>('Workflows')
  const [notice, setNotice] = useState('')

  const [popup, show] = useState<
    null | 'new' | 'search' | 'workspace' | 'createWorkspace' | 'team' | 'account'
  >(null)
  const [query, search] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [small, toggle] = useState(false),
    [mobile, drawer] = useState(false)
  const stamp = useRef(0)
  const ws = spaces?.find((w) => w.org === org) || spaces?.[0]
  const r = ws?.runs.find((x) => x.id === selected)
  const cursor = ws ? { org: ws.org, page: ws.page, focus: r?.id } : undefined
  async function loadPage(page: number) {
    if (!ws || busy) return
    stamp.current++
    setBusy(true)
    try {
      setSpaces(await api.list({ org: ws.org, page }))
      window.scrollTo(0, 0)
    } catch {
      setError('Unable to load workflow history.')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (org && ws?.org !== org) {
      setOrg(ws?.org || '')
      navigate('Workflows')
      setError('Workspace access changed.')
    }
  }, [ws?.org, org])
  function navigate(v: View | 'Connections', id = '', campaign = false) {
    setError('')
    setNotice('')
    plan(campaign)
    setView(v)
    setSelected(id)
    show(null)
    drawer(false)
    search('')
    window.scrollTo(0, 0)
  }
  function openRun(id: string, campaign = false) {
    navigate('Workflows', id, campaign)
  }
  useEffect(() => {
    if (!spaces?.length || selected !== null) return
    const hash = location.hash.slice(1)
    const params = new URLSearchParams(location.search)
    const workspace =
      spaces.find((s) => s.runs.some((run) => run.id === hash)) ||
      spaces.find((s) => s.org === params.get('workspace')) ||
      spaces[0]
    const connection = params.get('connection')
    if (workspace.role === 'owner' && (connection || params.get('view') === 'connections')) {
      setOrg(workspace.org)
      setView('Connections')
      setNotice(
        connection === 'gmail'
          ? 'Gmail connected. No email was sent.'
          : connection
            ? 'Google authorization did not finish. Check permissions and try again.'
            : '',
      )
      setSelected('')
      return
    }
    const page = Number(params.get('page'))
    if (Number.isInteger(page) && page > 0 && page <= 1000000 && workspace.page !== page) {
      const focus = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(hash) ? hash : undefined
      const stampId = ++stamp.current
      setBusy(true)
      api
        .list({ org: workspace.org, page, focus })
        .then((result) => {
          if (stamp.current === stampId) {
            setOrg(workspace.org)
            setSelected(focus || '')
            setSpaces(result)
          }
        })
        .catch(() => {
          setSelected('')
          setError('Unable to load this page.')
        })
        .finally(() => setBusy(false))
      return
    }
    const initialId = workspace.runs.find((run) => run.id === hash)?.id || ''
    setOrg(workspace.org)
    setSelected(initialId)
  }, [spaces, selected])
  useEffect(() => {
    if (selected !== null)
      history.replaceState(
        history.state,
        '',
        location.pathname +
          (ws ? '?workspace=' + ws.org + (ws.page ? '&page=' + ws.page : '') : '') +
          (view === 'Connections' ? '&view=connections' : '') +
          (selected ? '#' + selected : ''),
      )
  }, [selected, ws?.org, ws?.page, view])
  function create() {
    if (!ws?.connections.ai || !ws.online) {
      if (ws?.role === 'owner') navigate('Connections')
      else setError('Ask your workspace owner to check the Gemini connection and worker.')
      return
    }
    show('new')
    drawer(false)
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') drawer(false)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        show('search')
        search('')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    if (!spaces || busy || view === 'Connections') return
    const pending = spaces.some((w) =>
      w.runs.some((r) => ['queued', 'running', 'backoff'].includes(r.status)),
    )
    let active = true
    const refresh = async () => {
      if (document.hidden) return
      const i = ++stamp.current
      try {
        const result = await api.list(cursor)
        if (active && i === stamp.current) setSpaces(result)
      } catch {
        if (active) setError('Refresh failed. Check your connection or sign in again.')
      }
    }
    const t = setInterval(refresh, pending ? 3500 : 30000)
    return () => {
      active = false
      clearInterval(t)
    }
  }, [spaces, busy, api, selected, org, view])
  async function execute(cmd: Command) {
    if (busy) return false
    const parsed = commandSchema.safeParse(cmd)
    if (!parsed.success) {
      setError(
        'Please check ' +
          String(parsed.error.issues[0].path.at(-1)) +
          '. ' +
          parsed.error.issues[0].message,
      )
      return false
    }
    setBusy(true)
    stamp.current++
    setError('')
    try {
      const { id, error } = await api.execute(parsed.data)
      setSpaces(await api.list(cmd.action === 'create' ? undefined : cursor))
      if (error) {
        setError(error)
        return false
      }
      if (id && cmd.action === 'create') openRun(id)
      return true
    } catch (e) {
      const message = e instanceof Error ? e.message : ''
      setError(message.length < 140 && message ? message : 'Action failed. Refresh and try again.')
      return false
    } finally {
      setBusy(false)
    }
  }
  const close = () => {
    show(null)
    setError('')
  }
  const message = error && (
    <div className="error" role="alert" onClick={() => setError('')}>
      <AlertCircle size={16} />
      {error}
    </div>
  )
  const onboard = (
    <WorkspaceForm
      api={api}
      onCreate={async (id) => {
        setSpaces(await api.list())
        setOrg(id)
        navigate('Connections')
        setSelected('')
      }}
    />
  )
  if (!ws)
    return (
      <main className="screen standalone">
        <div className="panel authBox">
          <Logo />
          <h2>Create your workspace</h2>
          <p>Signed in as {user}</p>
          {onboard}
          <button className="outline" onClick={() => api.logout()}>
            Sign out
          </button>
        </div>
      </main>
    )
  const ready = !!ws.connections.ai && ws.online
  const reviews = ws.runs.filter((r) => r.status === 'review').length
  const filtered = ws.runs.filter((r) =>
    [r.title, r.client, r.recipient, r.id]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const visible = ws.runs.filter((x) =>
    view === 'Approvals' ? x.status === 'review' : view === 'Campaigns' ? !!x.campaign : true,
  )
  const initials = ws.user.includes('@')
    ? ws.user[0].toUpperCase()
    : ws.user
        .split(' ')
        .map((s) => s[0])
        .join('')
        .slice(0, 2)
  const rows = (items: Run[]) =>
    items.map((x) => (
      <button
        key={x.id}
        className="listRow"
        onClick={() => openRun(x.id, view === 'Campaigns' && !popup)}
      >
        <Mark name={x.client} />
        <span>
          <strong>{view === 'Campaigns' && !popup ? x.campaign?.headline : x.title}</strong>
          <small>
            {x.client} · {dateLabel(x.createdAt)}
          </small>
        </span>
        <Status status={x.status} />
        <ChevronRight size={15} />
      </button>
    ))
  return (
    <div className={'shell' + (small ? ' collapse' : '') + (mobile ? ' opened' : '')}>
      {mobile && (
        <button className="shade" aria-label="Dismiss menu" onClick={() => drawer(false)} />
      )}
      <aside>
        <div className="brandRow">
          <button
            className="brandBtn"
            aria-label="Relay home"
            onClick={() => navigate('Workflows')}
          >
            <Logo />
          </button>
          <button
            className="icon hideSide"
            onClick={() => {
              if (window.innerWidth <= 900) drawer(false)
              else toggle(true)
            }}
            aria-label="Hide sidebar"
          >
            <PanelLeft size={17} />
          </button>
        </div>
        <button className="workspace" onClick={() => show('workspace')}>
          <span className="orgIcon">
            <Building2 size={16} />
          </span>
          <strong>{ws.name}</strong>
          <ChevronsUpDown size={15} />
        </button>
        <nav>
          {(Object.keys(views) as View[]).map((key) => {
            const I = views[key]
            return (
              <button
                key={key}
                className={view === key ? 'navOn' : ''}
                onClick={() => navigate(key)}
              >
                <I size={16} />
                {key}
                {key === 'Approvals' && reviews > 0 && <span className="counter">{reviews}</span>}
              </button>
            )
          })}
          {ws.role === 'owner' && (
            <button
              className={view === 'Connections' ? 'navOn' : ''}
              onClick={() => navigate('Connections')}
            >
              <Plug size={16} />
              Connections
            </button>
          )}
        </nav>
        {ws.runs.length > 0 && (
          <div className="recent">
            <div className="overline">{ws.page ? 'Runs on this page' : 'Recent runs'}</div>
            {ws.runs.slice(0, 6).map((x) => (
              <button
                key={x.id}
                className={r?.id === x.id ? 'chosen' : ''}
                onClick={() => openRun(x.id)}
              >
                <Mark name={x.client} />
                <span>
                  {x.title}
                  <small>{x.client}</small>
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="sideBottom">
          {ws.role === 'owner' && (
            <button className="teamButton" onClick={() => show('team')}>
              <Building2 size={16} />
              Manage team
            </button>
          )}
          <button className="profile" onClick={() => show('account')}>
            <span className="avatar">{initials}</span>
            <span>
              <strong>{ws.user}</strong>
              <small>{ws.role}</small>
            </span>
            <ChevronsUpDown size={15} />
          </button>
        </div>
      </aside>
      <main>
        <header>
          <div className="crumbs">
            <button aria-label="Open menu" className="icon menu" onClick={() => drawer(true)}>
              <Menu size={21} />
            </button>
            {small && (
              <button
                className="icon expand"
                aria-label="Show sidebar"
                onClick={() => toggle(false)}
              >
                <PanelLeft size={19} />
              </button>
            )}
            <button onClick={() => navigate(view)}>{view}</button>
            {r && (
              <>
                <span className="divider">/</span>
                <strong className="mono">RUN-{r.id.slice(0, 6).toUpperCase()}</strong>
                <CopyButton label="Copy run ID" value={r.id} />
              </>
            )}
          </div>
          <div className="tools">
            <button
              className="search"
              aria-label="Search runs"
              onClick={() => {
                search('')
                show('search')
              }}
            >
              <Search size={16} />
              <span>Search runs</span>
              <kbd>Ctrl K</kbd>
            </button>
            {canWrite(ws.role) && ready && view !== 'Connections' && (
              <button className="primary" onClick={() => create()}>
                <Plus size={15} />
                New run
              </button>
            )}
          </div>
        </header>
        <div className={r ? 'page' : 'page indexPage'}>
          {!popup && message}
          {view === 'Connections' && ws.role === 'owner' ? (
            <Connections
              api={api}
              ws={ws}
              gmail={gmail}
              start={create}
              notice={notice}
              key={ws.org}
              refresh={async () => {
                const i = ++stamp.current
                const next = await api.list(cursor)
                if (i === stamp.current) setSpaces(next)
              }}
            />
          ) : r ? (
            <RunView
              initialPlan={showPlan}
              key={r.id}
              run={r}
              org={ws.org}
              role={ws.role}
              mail={ws.connections.mail}
              online={ws.online}
              settings={() => navigate('Connections')}
              busy={busy}
              execute={execute}
              newRun={create}
            />
          ) : (
            <>
              <div className="heading">
                <h1>{view}</h1>
                {(ws.page > 0 || ws.hasMore) && (
                  <div className="pager">
                    <button
                      className="outline"
                      disabled={busy || !ws.page}
                      onClick={() => loadPage(ws.page - 1)}
                    >
                      Newer
                    </button>
                    <small>Page {ws.page + 1}</small>
                    <button
                      className="outline"
                      disabled={busy || !ws.hasMore}
                      onClick={() => loadPage(ws.page + 1)}
                    >
                      Older
                    </button>
                  </div>
                )}
              </div>
              {!ready && view === 'Workflows' && canWrite(ws.role) && (
                <div className="setupHint">
                  <span>
                    {!ws.connections.ai
                      ? 'Connect Gemini to generate campaigns.'
                      : 'The workflow worker is offline.'}{' '}
                    {ws.role !== 'owner' && 'Contact your workspace owner.'}
                  </span>
                  {ws.role === 'owner' && (
                    <button className="outline" onClick={() => navigate('Connections')}>
                      Connections <ChevronRight size={15} />
                    </button>
                  )}
                </div>
              )}
              <section className="panel list">
                {visible.length === 0 ? (
                  <div className="empty">
                    <FolderOpen size={30} />
                    <h3>
                      {
                        {
                          Workflows: 'No workflows yet',
                          Approvals: 'No drafts awaiting review',
                          Campaigns: 'No campaigns yet',
                          'Activity log': 'No activity yet',
                        }[view === 'Connections' ? 'Workflows' : view]
                      }
                    </h3>
                    <p>
                      {view === 'Approvals'
                        ? 'No pending approvals on this page.'
                        : canWrite(ws.role)
                          ? 'Start with a client brief to create a campaign.'
                          : 'Work will appear here when a team member starts a run.'}
                    </p>
                    {view === 'Workflows' && canWrite(ws.role) && ready && (
                      <button className="primary start" onClick={create}>
                        <Plus size={16} />
                        New run
                      </button>
                    )}
                  </div>
                ) : view === 'Activity log' ? (
                  visible
                    .flatMap((x) => x.events.map((e) => ({ ...e, run: x })))
                    .sort((a, b) => b.at.localeCompare(a.at))
                    .map((e, i) => {
                      const I = icons[e.stage]
                      return (
                        <button className="listRow" key={i} onClick={() => openRun(e.run.id)}>
                          <I size={18} />
                          <span>
                            <strong>{e.message}</strong>
                            <small>{e.run.title}</small>
                          </span>
                          <small>
                            {dateLabel(e.at)} · {timeLabel(e.at)}
                          </small>
                        </button>
                      )
                    })
                ) : (
                  rows(visible)
                )}
              </section>
            </>
          )}
        </div>
      </main>
      {popup === 'new' && (
        <NewRun
          key={ws.org}
          close={close}
          busy={busy}
          submit={(data, requestKey) =>
            execute({ org: ws.org, action: 'create', requestKey, data })
          }
        />
      )}
      {popup === 'search' && (
        <Modal title="Search runs" close={close}>
          <input
            autoFocus
            type="search"
            placeholder="Search this page by run, client, email or ID"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <div className="results">
            {rows(filtered)}
            {!filtered.length && <p>No matching runs.</p>}
          </div>
        </Modal>
      )}
      {popup === 'workspace' && (
        <Modal title="Workspaces" close={close}>
          {
            <button className="outline" onClick={() => show('createWorkspace')}>
              <Plus size={15} />
              New workspace
            </button>
          }
          {spaces?.map((x) => (
            <button
              className="listRow"
              key={x.org}
              onClick={() => {
                setOrg(x.org)
                navigate('Workflows')
              }}
            >
              <Building2 size={18} />
              <span>
                {x.name}
                <small>{x.role}</small>
              </span>
              {x === ws && <Check size={16} />}
            </button>
          ))}
        </Modal>
      )}
      {popup === 'account' && (
        <Modal title="Account" close={close}>
          <p>
            {ws.user} · {ws.role} at {ws.name}
          </p>
          <button className="outline" onClick={() => api.logout()}>
            <LogOut size={16} />
            Sign out
          </button>
        </Modal>
      )}
      {popup === 'createWorkspace' && (
        <Modal title="New workspace" close={close}>
          {onboard}
        </Modal>
      )}
      {popup === 'team' && ws.role === 'owner' && (
        <Modal title="Manage team" close={close}>
          <Team api={api} org={ws.org} />
        </Modal>
      )}
      {popup && error && (
        <Modal title="Couldn’t save" close={() => setError('')}>
          {message}
        </Modal>
      )}
    </div>
  )
}
export function Logo() {
  return (
    <span className="logo">
      <svg
        width="28"
        height="26"
        viewBox="0 0 32 28"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.3"
        aria-hidden="true"
      >
        <path d="M1 23 12 5h6L7 23m6 0L24 5h6L19 23m7 0 4-6" />
      </svg>
      Relay
    </span>
  )
}
