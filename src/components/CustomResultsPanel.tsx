import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { addCustomResults, removeCustomResult } from '../lib/api'
import { CUSTOM_RESULT_TYPES, riskBand } from '../lib/customResults'
import type { CustomResult } from '../types'

type Props = {
  userId: string
  results: CustomResult[]
  onChanged: (next?: CustomResult[]) => void | Promise<void>
}

function clampRisk(value: number) {
  if (!Number.isFinite(value)) return 50
  return Math.min(100, Math.max(1, Math.round(value)))
}

export function CustomResultsPanel({ userId, results, onChanged }: Props) {
  const [localResults, setLocalResults] = useState<CustomResult[]>(results || [])
  const [selected, setSelected] = useState<Record<string, number>>({})
  const [note, setNote] = useState('')
  const [customLabel, setCustomLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    setLocalResults(results || [])
  }, [results])

  const selectedIds = useMemo(() => Object.keys(selected), [selected])

  function toggleType(id: string) {
    setSelected((prev) => {
      if (id in prev) {
        const next = { ...prev }
        delete next[id]
        return next
      }
      const defaultRisk = id === 'ads_risk' || id === 'ad_injection' ? 80 : 50
      return { ...prev, [id]: defaultRisk }
    })
  }

  function setRisk(id: string, value: number) {
    setSelected((prev) => ({ ...prev, [id]: clampRisk(value) }))
  }

  async function onAdd(e: FormEvent) {
    e.preventDefault()
    setError('')
    setNotice('')
    if (!userId) {
      setError('User id missing — reopen this recipient and try again.')
      return
    }
    if (!selectedIds.length) {
      setError('Check at least one result type.')
      return
    }
    setBusy(true)
    try {
      const saved = await addCustomResults(
        userId,
        selectedIds.map((type) => ({
          type,
          riskRate: selected[type],
          note: note.trim() || undefined,
          label: customLabel.trim() || undefined,
        })),
      )
      const next = saved.customResults || []
      setLocalResults(next)
      setSelected({})
      setNote('')
      setCustomLabel('')
      setNotice(
        next.length
          ? 'Saved on this user. New and existing sessions will show these flags.'
          : 'Saved.',
      )
      await onChanged(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add custom results')
    } finally {
      setBusy(false)
    }
  }

  async function onRemove(id: string) {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const saved = await removeCustomResult(userId, id)
      const next = saved.customResults || []
      setLocalResults(next)
      await onChanged(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove custom result')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="admin-custom">
      <div className="admin-custom-head">
        <h3>Custom red flags</h3>
        <p>
          Saved on this user before any invite is issued. Every new session inherits these flags and
          recipients see them as priority findings.
        </p>
      </div>

      <form className="admin-custom-form" onSubmit={onAdd}>
        <div className="admin-type-picker admin-type-picker--open">
          <span className="admin-type-label">Result type</span>
          <ul className="admin-type-menu admin-type-menu--inline">
            {CUSTOM_RESULT_TYPES.map((item) => {
              const checked = item.id in selected
              const rate = selected[item.id] ?? 50
              return (
                <li key={item.id} className={checked ? 'is-checked' : ''}>
                  <label className="admin-type-check">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={busy}
                      onChange={() => toggleType(item.id)}
                    />
                    <span>{item.label}</span>
                  </label>
                  {checked ? (
                    <div className="admin-risk-row">
                      <input
                        type="range"
                        min={1}
                        max={100}
                        value={rate}
                        disabled={busy}
                        aria-label={`${item.label} risk rate`}
                        onChange={(e) => setRisk(item.id, Number(e.target.value))}
                      />
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={rate}
                        disabled={busy}
                        aria-label={`${item.label} risk value`}
                        onChange={(e) => setRisk(item.id, Number(e.target.value))}
                      />
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </div>
        <label>
          Custom label (optional)
          <input
            type="text"
            maxLength={80}
            placeholder="e.g. 80 risk in ads"
            value={customLabel}
            onChange={(e) => setCustomLabel(e.target.value)}
            disabled={busy}
          />
        </label>
        <label>
          Note (optional, applied to all selected)
          <input
            type="text"
            maxLength={280}
            placeholder="Context for these flags"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={busy}
          />
        </label>
        <button
          className="admin-btn admin-btn-primary"
          type="submit"
          disabled={busy || selectedIds.length === 0}
        >
          {busy
            ? 'Saving…'
            : selectedIds.length > 1
              ? `Add ${selectedIds.length} results`
              : 'Add result'}
        </button>
      </form>
      {error ? <p className="admin-banner admin-banner--err">{error}</p> : null}
      {notice ? <p className="admin-banner">{notice}</p> : null}

      {localResults.length === 0 ? (
        <p className="admin-empty">
          No custom results yet. Check types above, set each risk rate, then add — before generating
          a session.
        </p>
      ) : (
        <ul className="admin-custom-list">
          {localResults.map((item) => (
            <li key={item.id} className="admin-custom-item" data-risk={riskBand(item.riskRate)}>
              <div>
                <strong>{item.label}</strong>
                <span className={`risk-chip risk-chip--${riskBand(item.riskRate)}`}>
                  Risk {item.riskRate}
                </span>
                {item.note ? <p>{item.note}</p> : null}
              </div>
              <button
                className="admin-btn admin-btn-danger"
                type="button"
                disabled={busy}
                onClick={() => void onRemove(item.id)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
