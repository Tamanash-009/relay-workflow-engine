'use client'
import React, { useState } from 'react'
import { Check, KeyRound, Mail, Activity } from 'lucide-react'
import type { Workspace } from '../core/contracts'
import type { ConnectionApi, ConnectionRequest, Catalog } from '../core/connections'

type Mode = 'ai' | 'gmail' | 'resend' | 'remove-ai' | 'remove-mail' | null
export function Connections({
  ws,
  api,
  gmail,
  refresh,
  start,
  notice,
}: {
  ws: Workspace
  api: ConnectionApi
  gmail: boolean
  refresh: () => Promise<void>
  start: () => void
  notice: string
}) {
  const { ai, mail } = ws.connections
  const [mode, setMode] = useState<Mode>(!ai && !notice ? 'ai' : null)
  const [key, setKey] = useState(''),
    [sender, setSender] = useState(''),
    [consent, allow] = useState(false)
  const [catalog, showModels] = useState<Catalog | null>(null)
  const [model, setModel] = useState(''),
    [embedding, setEmbedding] = useState('')
  const [busy, wait] = useState(false),
    [message, notify] = useState(notice),
    [error, warn] = useState('')
  function reset(next: Mode) {
    setKey('')
    setSender('')
    allow(false)
    setMode(next)
    showModels(null)
    setModel('')
    setEmbedding('')
    warn('')
    notify('')
  }
  async function submit(input: ConnectionRequest) {
    if (busy) return
    wait(true)
    warn('')
    notify('')
    try {
      const result = await api.connect(input)
      if (result.error) {
        warn(result.error)
        return
      }
      if (result.url) {
        window.location.assign(result.url)
        return
      }
      if (result.catalog) {
        showModels(result.catalog)
        return
      }
      if (!result.success) {
        warn('Could not save the connection.')
        return
      }
      reset(null)
      await refresh()
      notify(
        input.action === 'remove'
          ? 'Disconnected. Relay deleted the stored credential.'
          : input.action === 'gemini'
            ? 'Gemini connected. Your workspace can now use this key.'
            : 'Sending key saved. No email was sent.',
      )
    } catch {
      warn('Connection status unavailable. Reload to check whether the change was saved.')
    } finally {
      wait(false)
    }
  }
  function saveAI(browse = false) {
    if (!consent || !key) return
    void submit({
      action: 'gemini',
      org: ws.org,
      key,
      expected: ai?.revision ?? null,
      consent: true,
      ...(browse ? { browse: true as const } : catalog ? { choice: { model, embedding } } : {}),
    })
  }
  const action = (name: string, m: Mode) => (
    <button type="button" className="outline" disabled={busy} onClick={() => reset(m)}>
      {name}
    </button>
  )
  const secretField = (
    <label>
      {mode === 'resend' ? 'Resend' : 'Gemini'} API key
      <input
        type="password"
        autoComplete="new-password"
        autoCapitalize="off"
        spellCheck={false}
        required
        minLength={16}
        maxLength={512}
        value={key}
        onChange={(e) => {
          setKey(e.target.value)
          showModels(null)
          setModel('')
          setEmbedding('')
        }}
      />
    </label>
  )
  const permission = (text: string) => (
    <label className="permission">
      <input type="checkbox" required checked={consent} onChange={(e) => allow(e.target.checked)} />
      <span>{text}</span>
    </label>
  )
  function remove(slot: 'ai' | 'mail') {
    const c = ws.connections[slot]
    if (!c) return null
    return (
      <div className="connectionForm">
        <strong>Disconnect {slot === 'ai' ? 'Gemini' : c.sender}?</strong>
        <p>
          Relay will delete this credential. Queued work using it will stop. Requests already sent
          to the provider can finish. To revoke provider access everywhere, remove it in your
          provider account too.
        </p>
        <div className="connectionButtons">
          {action('Cancel', null)}
          <button
            className="danger"
            disabled={busy}
            onClick={() => submit({ action: 'remove', org: ws.org, slot, expected: c.revision })}
          >
            Confirm disconnect
          </button>
        </div>
      </div>
    )
  }
  const status = (yes: boolean, text: string) => (
    <span className="connectionStatus">
      {yes && <Check size={14} />}
      {text}
    </span>
  )
  const feedback = (
    <div aria-live="polite">
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </div>
  )
  return (
    <section className="connections" aria-label="Workspace connections">
      <div className="heading">
        <div>
          <h1>Connections</h1>
          <p>Manage the services and permissions for {ws.name}.</p>
        </div>
        {ai && ws.online && (
          <button className="primary" onClick={start}>
            New run
          </button>
        )}
      </div>
      {!mode && feedback}
      <section className="connectionRow">
        <div className="connectionTop">
          <KeyRound size={18} />
          <h2>Gemini</h2>
          {status(!!ai, ai ? 'Connected' : 'Required')}
        </div>
        {ai && (
          <p className="modelNames">
            {ai.model} · {ai.embedding}
          </p>
        )}
        {mode === 'ai' ? (
          <form
            className="connectionForm"
            onSubmit={(e) => {
              e.preventDefault()
              saveAI()
            }}
          >
            <p>
              Use your own key for campaign writing and brief retrieval.{' '}
              <a
                target="_blank"
                rel="noopener noreferrer"
                href="https://aistudio.google.com/apikey"
              >
                Get a key
              </a>
            </p>
            {secretField}
            {catalog ? (
              <div className="modelChoice">
                {(['models', 'embeddings'] as const).map((k) => (
                  <label key={k}>
                    {k === 'models' ? 'Writing model' : 'Embedding model'}
                    <select
                      required
                      value={k === 'models' ? model : embedding}
                      onChange={(e) => (k === 'models' ? setModel : setEmbedding)(e.target.value)}
                    >
                      <option value="">Select a model</option>
                      {catalog[k].map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            ) : (
              <small>
                Relay looks for stable Flash and embedding models your key can use. You can also
                choose them yourself.
              </small>
            )}
            {permission(
              'Allow this workspace to send briefs and relevant prior context to Gemini. Members who can start runs may use my API quota and incur charges.',
            )}
            {ai && (
              <small>
                Replacing a key stops queued work using the previous key. You can retry generation
                with the new connection.
              </small>
            )}
            {feedback}
            <div className="connectionButtons">
              <button className="primary" disabled={busy || !consent || !key}>
                {busy ? 'Checking…' : ai ? 'Replace key' : 'Connect Gemini'}
              </button>
              {!catalog && (
                <button
                  type="button"
                  disabled={busy || !consent || !key}
                  className="outline"
                  onClick={() => saveAI(true)}
                >
                  Choose models
                </button>
              )}
              {action('Cancel', null)}
            </div>
          </form>
        ) : mode === 'remove-ai' ? (
          remove('ai')
        ) : (
          <div className="connectionButtons">
            {action(ai ? 'Replace key' : 'Connect Gemini', 'ai')}
            {ai && action('Disconnect', 'remove-ai')}
          </div>
        )}
      </section>
      <section className="connectionRow">
        <div className="connectionTop">
          <Mail size={18} />
          <h2>Email delivery</h2>
          {status(!!mail, mail ? (mail.provider === 'gmail' ? 'Gmail' : 'Resend') : 'Optional')}
        </div>
        <p>
          {mail?.sender ||
            'Draft and export without a sender. Connect an account to send approved emails.'}
        </p>
        {mode === 'resend' || mode === 'gmail' ? (
          <form
            className="connectionForm"
            onSubmit={(e) => {
              e.preventDefault()
              if (!consent) return
              const shared = {
                org: ws.org,
                consent: true as const,
                expected: mail?.revision ?? null,
              }
              void submit(
                mode === 'gmail'
                  ? { ...shared, action: 'gmail' }
                  : { ...shared, action: 'resend', sender, key },
              )
            }}
          >
            {mode === 'resend' ? (
              <>
                <p>
                  Use a{' '}
                  <a href="https://resend.com/api-keys" target="_blank" rel="noopener noreferrer">
                    sending-only key
                  </a>{' '}
                  and a verified domain. Restricted keys can’t confirm the sender domain until the
                  first approved send.
                </p>
                {secretField}
                <label>
                  Sender email
                  <input
                    type="email"
                    value={sender}
                    maxLength={254}
                    required
                    onChange={(e) => setSender(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <p>
                Choose a Google account to verify its address and grant send permission. Relay does
                not request access to read your inbox.
              </p>
            )}
            {permission(
              'Allow owners and reviewers to send from this account after reviewing each recipient and approving the exact email.',
            )}
            {mail && (
              <small>
                Changing accounts blocks previously approved emails that have not been sent.
              </small>
            )}
            {feedback}
            <div className="connectionButtons">
              <button className="primary" disabled={!consent || busy}>
                {busy
                  ? 'Connecting…'
                  : mode === 'gmail'
                    ? 'Continue with Google'
                    : 'Connect Resend'}
              </button>
              {action('Cancel', null)}
            </div>
          </form>
        ) : mode === 'remove-mail' ? (
          remove('mail')
        ) : (
          <>
            <div className="connectionButtons">
              {gmail &&
                action(mail?.provider === 'gmail' ? 'Reconnect Gmail' : 'Connect Gmail', 'gmail')}
              {action(
                mail?.provider === 'resend' ? 'Replace Resend key' : 'Connect Resend',
                'resend',
              )}
              {mail && action('Disconnect', 'remove-mail')}
            </div>
            
          </>
        )}
      </section>
      <section className="connectionRow">
        <div className="connectionTop">
          <Activity size={18} />
          <h2>Workflow worker</h2>
          {status(ws.online, ws.online ? 'Online' : 'Offline')}
        </div>
        <p>
          {ws.online
            ? 'The worker has checked in within the last three minutes.'
            : 'You can save connections now. Ask the host to start the worker before running a brief.'}
        </p>
        <div className="connectionButtons">
          <button
            className="outline"
            disabled={busy}
            onClick={async () => {
              wait(true)
              try {
                await refresh()
              } catch {
                warn('Refresh failed.')
              } finally {
                wait(false)
              }
            }}
          >
            Refresh status
          </button>
        </div>
      </section>
      <small>
        Keys are encrypted on the server. Only owners can replace or remove a connection.
      </small>
    </section>
  )
}
