import { useState } from 'react'

export const focusCell = (row: number, col: number) => document.querySelector<HTMLInputElement>(`[data-cell="${row}:${col}"]`)?.focus()

/**
 * One spreadsheet cell. It holds what is typed until it is committed (leaving it or Enter); Escape puts the old value back.
 * `commit` returns a message when the text is not acceptable, and the cell then keeps the text and says why.
 */
export function Cell({ label, value, row, col, disabled, text, placeholder, commit }: {
  label: string
  value: string
  row: number
  col: number
  disabled?: boolean
  text?: boolean
  placeholder?: string
  commit: (text: string) => string | void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const finish = (typed: string): boolean => {
    if (typed === value) {
      setDraft(null)
      setError('')
      return true
    }
    const problem = commit(typed)
    if (problem) {
      setError(problem)
      return false
    }
    setDraft(null)
    setError('')
    return true
  }
  return (
    <input
      className={text ? 'cell cell-text' : 'cell'}
      aria-label={label}
      aria-invalid={!!error}
      title={error || undefined}
      data-cell={`${row}:${col}`}
      data-dirty={draft !== null && draft !== value}
      inputMode={text ? undefined : 'decimal'}
      autoComplete="off"
      disabled={disabled}
      placeholder={placeholder}
      value={draft ?? value}
      onFocus={(e) => {
        setDraft(value)
        e.currentTarget.select()
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => void finish(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setDraft(null)
          setError('')
        } else if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          if (e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return
          e.preventDefault()
          if (finish(e.currentTarget.value)) focusCell(row + (e.key === 'ArrowUp' ? -1 : 1), col)
        }
      }}
    />
  )
}
