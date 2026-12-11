import { useState } from 'react'

/** Type a name and press Enter: the line is added and the box stays ready for the next one. */
export function AddInput({ label, placeholder, disabled, autoFocus, onAdd, onCancel, onFocus }: {
  label: string
  placeholder: string
  disabled?: boolean
  autoFocus?: boolean
  /** Returns a message when the line cannot be added. */
  onAdd: (name: string) => string
  onCancel?: () => void
  onFocus?: () => void
}) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  return (
    <div>
      <input
        className="cell cell-text"
        aria-label={label}
        aria-invalid={!!error}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        autoComplete="off"
        value={text}
        onFocus={onFocus}
        onChange={(e) => {
          setText(e.target.value)
          setError('')
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && text.trim()) {
            e.preventDefault()
            if (text.trim().length > 120) return setError('Use at most 120 characters.')
            const problem = onAdd(text.trim())
            if (problem) setError(problem)
            else setText('')
          } else if (e.key === 'Escape') {
            setText('')
            onCancel?.()
          }
        }}
      />
      {error && (
        <p role="alert" className="error px-1.5 text-xs">
          {error}
        </p>
      )}
    </div>
  )
}
