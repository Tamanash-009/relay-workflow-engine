'use client'
import React from 'react'
import { useEffect, useState } from 'react'
import type { Grant, Person } from '../core/contracts'
type Result = { error?: string }
export type TeamApi = {
  createWorkspace: (name: string) => Promise<Result & { id?: string }>
  roster: (org: string) => Promise<Result & { members?: Person[] }>
  updateAccess: (g: Omit<Grant, 'role'> & { role: Grant['role'] | null }) => Promise<Result>
}
export function WorkspaceForm({
  api,
  onCreate,
}: {
  api: TeamApi
  onCreate: (id: string) => Promise<void>
}) {
  const [name, setName] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError('')
        try {
          const r = await api.createWorkspace(name)
          if (r.id) await onCreate(r.id)
          else setError(r.error || 'Unable to create this workspace.')
        } catch {
          setError('Unable to reach the server. Please try again.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <label>
        Workspace name
        <input
          required
          autoFocus
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy || !name.trim()}>
        {busy ? 'Creating…' : 'Create workspace'}
      </button>
    </form>
  )
}
export function Team({ api, org }: { api: TeamApi; org: string }) {
  const [list, setList] = useState<Person[] | null>(null),
    [address, setAddress] = useState(''),
    [role, setRole] = useState<Grant['role'] | ''>(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('')
  const [remove, setRemove] = useState('')
  useEffect(() => {
    let mounted = true
    api
      .roster(org)
      .then((r) => {
        if (mounted) {
          setList(r.members || [])
          setNotice(r.error || '')
        }
      })
      .catch(() => {
        if (mounted) setNotice('Unable to load team.')
      })
    return () => {
      mounted = false
    }
  }, [api, org])
  async function save(addr: string, next: Grant['role'] | null) {
    setBusy(true)
    setNotice('')
    try {
      const result = await api.updateAccess({ org, address: addr, role: next })
      if (result.error) {
        setNotice(result.error)
        return
      }
      setRole('')
      setAddress('')
      setRemove('')
      const r = await api.roster(org)
      setList(r.members || [])
      setNotice(r.error || (next ? 'Access saved.' : 'Access removed.'))
    } catch {
      setNotice('Unable to confirm the change. Reopen the team list.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <p>
        Only members can open this workspace. New email invitations require verified Supabase email sign-in within seven days. Signing in with ChatGPT alone creates a separate account and cannot redeem an email invitation.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (role) void save(address, role)
        }}
      >
        <label>
          Email address
          <input
            type="email"
            required
            maxLength={254}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </label>
        <label>
          Permission
          <select required value={role} onChange={(e) => setRole(e.target.value as Grant['role'])}>
            <option disabled value="">
              Choose a role
            </option>
            <option value="viewer">Viewer · Read only</option>
            <option value="editor">Editor · Create and edit</option>
            <option value="reviewer">Reviewer · Edit and approve</option>
          </select>
        </label>
        <button className="primary" disabled={busy || !role}>
          Save access
        </button>
      </form>
      <small role="status">{notice || (!list ? 'Loading members…' : '')}</small>
      {list?.map((m) => (
        <div key={m.address} className="teamRow">
          <span>
            {m.address}
            <small>
              {m.role}
              {m.pending ? ' · Pending sign-in' : ''}
            </small>
          </span>
          {m.role !== 'owner' &&
            (remove === m.address ? (
              <>
                <button disabled={busy} onClick={() => setRemove('')}>
                  Cancel
                </button>
                <button className="outline" disabled={busy} onClick={() => save(m.address, null)}>
                  Confirm removal
                </button>
              </>
            ) : (
              <button className="outline" onClick={() => setRemove(m.address)}>
                Remove
              </button>
            ))}
        </div>
      ))}
    </>
  )
}
