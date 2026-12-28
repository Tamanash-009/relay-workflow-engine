import React from 'react'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import {
  FileText,
  Download,
  Layers3,
  Mail,
  Send,
  UserRoundCheck,
  Check,
  X,
  AlertTriangle,
  Copy,
  PenLine,
  LoaderCircle,
  RefreshCw,
  CircleCheck,
  CheckCheck,
  Braces,
  BookOpenText,
  SquareTerminal,
  Pause,
  CirclePause,
  MoreHorizontal,
  GitBranch,
  ShieldCheck,
} from 'lucide-react'
import {
  canReview,
  canWrite,
  canRetry,
  stages,
  type Run,
  type Stage,
  type Role,
  type Command,
  type State,
} from '../core/contracts'

export const statusNames: Record<State, string> = {
  queued: 'Queued',
  running: 'Running',
  review: 'Awaiting approval',
  completed: 'Completed',
  declined: 'Rejected',
  backoff: 'Retry scheduled',
  failed: 'Failed',
  uncertain: 'Check delivery',
}
export const icons = {
  intake: FileText,
  campaign: Layers3,
  draft: Mail,
  approval: UserRoundCheck,
  dispatch: Send,
}
export const stageNames = {
  intake: 'Brief analysis',
  campaign: 'Campaign plan',
  draft: 'Email draft',
  approval: 'Approval',
  dispatch: 'Dispatch',
}
export function Status({ status }: { status: State }) {
  const I =
    status === 'review'
      ? CirclePause
      : status === 'completed'
        ? CircleCheck
        : status === 'declined'
          ? X
          : status === 'failed' || status === 'uncertain'
            ? AlertTriangle
            : LoaderCircle
  return (
    <span className={'badge ' + status}>
      <I size={14} />
      {statusNames[status]}
    </span>
  )
}
export function Mark({ name }: { name: string }) {
  return (
    <span className="mark" aria-hidden="true">
      {Array.from(name.trim())[0]?.toUpperCase()}
    </span>
  )
}
export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [done, set] = useState(false)
  return (
    <button
      className="icon"
      title={done ? 'Copied' : label}
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          set(true)
          setTimeout(() => set(false), 1800)
        } catch {
          window.prompt('Copy this text', value)
        }
      }}
    >
      {done ? <CheckCheck size={17} /> : <Copy size={16} />}
    </button>
  )
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal">
        <div className="between">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function dateLabel(s: string) {
  return new Date(s).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}
export function timeLabel(s: string) {
  return new Date(s).toLocaleTimeString('en-GB', {
    timeZone: 'UTC',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}
type Tab = 'draft' | 'campaign' | 'intake'
function Inspector({ run, select }: { run: Run; select: (stage: Stage) => void }) {
  const index = stages.indexOf(run.stage)
  const finished = run.status === 'completed' ? 5 : index
  const paused = run.status === 'review'
  const bad = ['failed', 'uncertain', 'declined'].includes(run.status)
  const roles = {
    intake: 'Analyst',
    campaign: 'Strategist',
    draft: 'Copywriter',
    approval: 'Reviewer',
    dispatch: 'Email service',
  }
  const history = run.events.slice().reverse()
  const doneTimes = [
    'Brief analyzed',
    'Campaign generated',
    'Email drafted',
    'Email approved',
    'Email accepted by provider',
  ]
  const timestamps = [
    run.createdAt,
    ...doneTimes.map((label) => history.find((e) => e.message === label)?.at),
  ]
  return (
    <div className="inspector">
      <section className="pipeline" aria-label="Workflow progress">
        <div className="sectionTitle">
          <GitBranch size={16} />
          Execution<span className="tally">{finished} / 5</span>
        </div>
        <div className="meter" aria-hidden="true">
          {stages.map((k, i) => (
            <i key={k} className={i < finished ? 'lit' : i === index ? 'striped' : ''} />
          ))}
        </div>
        {stages.map((s, i) => {
          const done = i < finished,
            current = i === index && !done
          const state = done ? 'done' : current ? 'now' : 'later'
          const Icon = done ? Check : bad ? X : paused ? Pause : LoaderCircle
          const start = timestamps[i],
            end = timestamps[i + 1]
          const duration =
            done && start && end
              ? Math.max(0, (Date.parse(end) - Date.parse(start)) / 1000)
              : undefined
          return (
            <button
              key={s}
              className={'node ' + state}
              onClick={() => select(s)}
              aria-current={current ? 'step' : undefined}
              aria-label={
                stageNames[s] +
                ', ' +
                (done ? 'completed' : current ? statusNames[run.status] : 'pending')
              }
            >
              <span className="pin">
                {(current || done) && (
                  <Icon
                    size={12}
                    fill={current && paused ? 'currentColor' : 'none'}
                    strokeWidth={2.5}
                    className={current && !paused && !bad ? 'spin' : ''}
                  />
                )}
              </span>
              <span className="nodeName">
                {stageNames[s]}
                <small>{roles[s]}</small>
              </span>
              <time>
                {current
                  ? paused
                    ? 'Waiting'
                    : statusNames[run.status]
                  : duration !== undefined
                    ? duration < 60
                      ? Number(duration.toFixed(1)) + 's'
                      : Math.floor(duration / 60) + 'm'
                    : '—'}
              </time>
            </button>
          )
        })}
      </section>
      <section className="timeline">
        <div className="sectionTitle">
          <SquareTerminal size={16} />
          Event log<small>UTC</small>
          <CopyButton
            label="Copy event log"
            value={history
              .map((e) => e.at + '  ' + e.message + (e.actor ? '  ' + e.actor : ''))
              .join('\n')}
          />
        </div>
        <ol>
          {history.map((e, i) => (
            <li key={i} title={e.actor ? 'Actor ' + e.actor : dateLabel(e.at)}>
              <time>{timeLabel(e.at)}</time>
              <span>{e.message}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
type RunProps = {
  initialPlan: boolean
  run: Run
  org: string
  role: Role
  mail: import('../core/connections').Connections['mail']
  online: boolean
  settings: () => void
  busy: boolean
  execute: (c: Command) => Promise<boolean>
  newRun: () => void
}
export function RunView({
  initialPlan,
  run: r,
  org,
  role,
  mail,
  online,
  settings,
  busy,
  execute,
  newRun,
}: RunProps) {
  const [tab, setTab] = useState<Tab>(
    initialPlan && r.campaign ? 'campaign' : r.draft ? 'draft' : r.campaign ? 'campaign' : 'intake',
  )
  const [modal, setModal] = useState<'edit' | 'reject' | Stage | null>(null)
  const [edit, setEdit] = useState({ version: r.version, subject: '', body: '' })
  const [more, setMore] = useState(false)
  const [source, raw] = useState(false)
  const prev = useRef(r.stage)
  useEffect(() => {
    if (prev.current !== 'approval' && r.stage === 'approval') setTab('draft')
    prev.current = r.stage
  }, [r.stage])
  const json = JSON.stringify(
    tab === 'draft'
      ? r.draft
      : tab === 'campaign'
        ? r.campaign
        : { brief: r.brief, analysis: r.analysis },
    null,
    2,
  )

  const { draft, campaign, analysis } = r
  const review = r.status === 'review'
  const [reviewedVersion, setReviewedVersion] = useState(review ? r.version : null)
  useEffect(() => {
    if (review && reviewedVersion === null) setReviewedVersion(r.version)
  }, [review, reviewedVersion, r.version])
  const updated = review && reviewedVersion !== r.version
  const id = { id: r.id, org, version: r.version }
  const actions = canReview(role)
  const waiting = ['queued', 'backoff', 'running'].includes(r.status)
  const select = (s: Stage) => {
    raw(false)
    if (s === 'intake' || (s === 'draft' && draft) || (s === 'campaign' && campaign)) setTab(s)
    else if (s === 'approval' && review) setTab('draft')
    else setModal(s)
  }
  const tabs: Tab[] = ['draft', 'campaign', 'intake']
  const content =
    tab === 'draft' && draft
      ? 'To: ' + r.recipient + '\nSubject: ' + draft.subject + '\n\n' + draft.body
      : tab === 'campaign' && campaign
        ? [
            campaign.headline,
            campaign.approach,
            ...campaign.assets.map((a) => a.channel + '\n' + a.copy + '\n' + a.cta),
          ].join('\n\n')
        : r.brief
  return (
    <>
      <div className="columns">
        <div className="workspaceBody">
          <div className="heading">
            <div className="titleText">
              <h1>{r.title}</h1>
              <div className="meta">
                <span className="client">
                  <Mark name={r.client} />
                  {r.client}
                </span>
                <i />
                <span>{dateLabel(r.createdAt)}</span>
                <i />
                <Status status={r.status} />
              </div>
            </div>
            <button
              className="icon more"
              title="Run details"
              aria-label="Run details"
              onClick={() => setMore(!more)}
              aria-expanded={more}
            >
              <MoreHorizontal size={19} />
            </button>
          </div>
          {more && (
            <div className="details panel">
              <span>
                <b>Run ID</b> {r.id} <CopyButton value={r.id} label="Copy run ID" />
              </span>
              <span>
                <b>Version</b> {r.version}
              </span>
              <span>
                <b>Attempt</b> {r.attempt}
              </span>
              <span>
                <b>Runtime</b> PostgreSQL
              </span>
              {r.providerId && (
                <span>
                  <b>Provider ID</b> {r.providerId}
                </span>
              )}
            </div>
          )}

          {(r.error || r.status === 'declined' || r.status === 'completed' || waiting) && (
            <div className={'notice ' + r.status}>
              {waiting ? (
                <LoaderCircle className="spin" size={18} />
              ) : r.status === 'completed' ? (
                <CircleCheck size={18} />
              ) : (
                <AlertTriangle size={18} />
              )}
              <span>
                {r.error ||
                  (r.status === 'declined'
                    ? 'Email rejected. This run is closed.'
                    : r.status === 'completed'
                      ? 'Email accepted by the delivery provider.'
                      : stageNames[r.stage] + ' is ' + statusNames[r.status].toLowerCase() + '.')}
              </span>
              {r.status === 'failed' && canRetry(role, r.stage) && (
                <button
                  disabled={busy}
                  className="outline"
                  onClick={() => execute({ ...id, action: 'retry' })}
                >
                  <RefreshCw size={16} />
                  Retry step
                </button>
              )}
              {r.status === 'declined' && canWrite(role) && (
                <button className="outline" onClick={newRun}>
                  New run
                </button>
              )}
            </div>
          )}
          <section className="review">
            <div className="panelHead tabs">
              {tabs.map((k) => {
                const I = icons[k]
                return (
                  <button
                    key={k}
                    aria-pressed={k === tab}
                    className={k === tab ? 'current' : ''}
                    onClick={() => setTab(k)}
                  >
                    <I size={17} />
                    {k === 'draft' ? 'Email draft' : k === 'campaign' ? 'Campaign' : 'Brief'}
                  </button>
                )
              })}
              <div className="tabTools">
                <button
                  className={'icon' + (source ? ' selected' : '')}
                  title="Toggle JSON"
                  aria-label="Toggle JSON"
                  aria-pressed={source}
                  onClick={() => raw(!source)}
                >
                  <Braces size={17} />
                </button>
                {tab === 'draft' && review && role !== 'viewer' && draft && (
                  <button
                    className="icon"
                    title="Edit draft"
                    aria-label="Edit draft"
                    onClick={() => {
                      setEdit({ ...draft, version: r.version })
                      setModal('edit')
                    }}
                  >
                    <PenLine size={16} />
                  </button>
                )}
                <button
                  className="icon"
                  title="Download current tab"
                  aria-label="Download current tab"
                  onClick={() => {
                    const url = URL.createObjectURL(
                      new Blob([source ? json : content], {
                        type: source ? 'application/json' : 'text/plain;charset=utf-8',
                      }),
                    )
                    const link = document.createElement('a')
                    link.href = url
                    link.download =
                      'relay-' + r.id.slice(0, 8) + '-' + tab + (source ? '.json' : '.txt')
                    link.click()
                    setTimeout(() => URL.revokeObjectURL(url), 1000)
                  }}
                >
                  <Download size={16} />
                </button>
                <CopyButton value={source ? json : content} label="Copy content" />
              </div>
            </div>
            {source ? (
              <pre className="source">{json}</pre>
            ) : tab === 'draft' && draft ? (
              <>
                <div className="mailHead">
                  <div>
                    <span>From</span>
                    <strong>{r.sender || mail?.sender || 'Draft only'}</strong>
                  </div>
                  <div>
                    <span>To</span>
                    <strong>{r.recipient}</strong>
                  </div>
                  <div>
                    <span>Subject</span>
                    <strong>{draft.subject}</strong>
                  </div>
                </div>
                <div className="letter">{draft.body}</div>
              </>
            ) : tab === 'campaign' && campaign ? (
              <div className="prose">
                <h3>{campaign.headline}</h3>
                <p>{campaign.approach}</p>
                {campaign.assets.map((a) => (
                  <article key={a.channel}>
                    <div className="between">
                      <h4>{a.channel}</h4>
                      <CopyButton label={'Copy ' + a.channel} value={a.copy + '\n' + a.cta} />
                    </div>
                    <p>{a.copy}</p>
                    <strong>{a.cta}</strong>
                  </article>
                ))}
              </div>
            ) : tab === 'intake' ? (
              <div className="prose">
                <h3>Client brief</h3>
                <p>{r.brief}</p>
                {analysis && (
                  <article>
                    <h4>Objective</h4>
                    <p>{analysis.objective}</p>
                    <h4>Audience</h4>
                    <p>{analysis.audience}</p>
                    <h4>Tone</h4>
                    <p>{analysis.voice}</p>
                    {analysis.constraints.length > 0 && (
                      <>
                        <h4>Constraints</h4>
                        <p>{analysis.constraints.join('\n')}</p>
                      </>
                    )}
                  </article>
                )}
              </div>
            ) : (
              <div className="empty">
                <BookOpenText />
                <h3>{stageNames[tab]} pending</h3>
                <p>This output will appear after the agent completes its step.</p>
              </div>
            )}
            {review && (
              <div className="reviewBar">
                <span>
                  <ShieldCheck size={15} />
                  Approval required
                </span>
                {updated ? (
                  <button
                    className="outline"
                    onClick={() => {
                      setTab('draft')
                      raw(false)
                      setReviewedVersion(r.version)
                    }}
                  >
                    Review updated draft
                  </button>
                ) : tab !== 'draft' || source ? (
                  <button
                    className="primary"
                    onClick={() => {
                      raw(false)
                      setTab('draft')
                    }}
                  >
                    Review email
                  </button>
                ) : actions ? (
                  <div>
                    <button
                      className="outline reject"
                      disabled={busy}
                      onClick={() => setModal('reject')}
                    >
                      Reject
                    </button>
                    {mail && online ? (
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() =>
                          execute({
                            ...id,
                            action: 'approve',
                            sender: mail.sender,
                            connection: mail.revision,
                          })
                        }
                      >
                        <Check size={16} strokeWidth={2.4} />
                        Approve &amp; send
                      </button>
                    ) : role === 'owner' ? (
                      <button className="outline" onClick={settings}>
                        {mail ? 'Check worker' : 'Connect sender'}
                      </button>
                    ) : (
                      <small>{mail ? 'Worker offline' : 'No sender connected'}</small>
                    )}
                  </div>
                ) : (
                  <small>Waiting for a reviewer</small>
                )}
              </div>
            )}
          </section>
        </div>
        <Inspector run={r} select={select} />
      </div>
      {modal && (
        <Modal
          title={
            modal === 'edit'
              ? 'Edit email draft'
              : modal === 'reject'
                ? 'Reject this email?'
                : stageNames[modal]
          }
          close={() => setModal(null)}
        >
          {modal === 'edit' ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                if (
                  await execute({
                    ...id,
                    version: edit.version,
                    action: 'edit',
                    data: { subject: edit.subject, body: edit.body },
                  })
                ) {
                  setReviewedVersion(edit.version + 1)
                  setModal(null)
                }
              }}
            >
              <label>
                Subject
                <input
                  required
                  maxLength={160}
                  value={edit.subject}
                  onChange={(e) => setEdit({ ...edit, subject: e.target.value })}
                />
              </label>
              <label>
                Message
                <textarea
                  required
                  minLength={10}
                  maxLength={3500}
                  rows={10}
                  value={edit.body}
                  onChange={(e) => setEdit({ ...edit, body: e.target.value })}
                />
              </label>
              {edit.version !== r.version && (
                <p>This draft has changed. Reopen the editor to see the latest version.</p>
              )}
              <div className="formActions">
                <button type="button" className="outline" onClick={() => setModal(null)}>
                  Cancel
                </button>
                <button disabled={busy || edit.version !== r.version} className="primary">
                  Save draft
                </button>
              </div>
            </form>
          ) : modal === 'reject' ? (
            <>
              <p>
                The workflow will stop here. Nothing will be sent to {r.recipient}. This decision
                closes the run.
              </p>
              <div className="formActions">
                <button className="outline" onClick={() => setModal(null)}>
                  Cancel
                </button>
                <button
                  disabled={busy || updated || !review}
                  className="danger"
                  onClick={async () => {
                    if (await execute({ ...id, action: 'reject' })) setModal(null)
                  }}
                >
                  Reject email
                </button>
              </div>
            </>
          ) : (
            <p>
              {modal === 'dispatch'
                ? r.status === 'completed'
                  ? 'The provider accepted this email.'
                  : 'Dispatch requires a reviewer to approve the exact email draft.'
                : modal === 'approval'
                  ? r.status === 'declined'
                    ? 'A reviewer rejected this draft.'
                    : r.stage === 'dispatch'
                      ? 'The email was approved.'
                      : 'Review begins once the copywriter finishes the email.'
                  : 'This step will start once the previous step finishes.'}
            </p>
          )}
        </Modal>
      )}
    </>
  )
}
