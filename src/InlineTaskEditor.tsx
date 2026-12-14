import { useState } from 'react'
import { Check } from 'lucide-react'
import { messages, type AppLocale } from './i18n'
import { dateKeyToGoogleDue, dueToDateKey } from './lib/dates'
import type { TaskPatch, TaskWithList } from './types/googleTasks'

interface Props {
  task: TaskWithList
  locale: AppLocale
  disabled: boolean
  onSave: (task: TaskWithList, patch: TaskPatch) => Promise<void>
  onClose: () => void
}

export function InlineTaskEditor({ task, locale, disabled, onSave, onClose }: Props) {
  const m = messages[locale]
  const [original] = useState(task)
  const [title, setTitle] = useState(task.title)
  const [notes, setNotes] = useState(task.notes ?? '')
  const [due, setDue] = useState(dueToDateKey(task.due) ?? '')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const canEditNotes = task.assignmentInfo?.surfaceType !== 'DOCUMENT'

  async function save() {
    if (disabled || saving || !title.trim()) return
    const patch: TaskPatch = {}
    if (title.trim() !== original.title) patch.title = title.trim()
    if (canEditNotes && notes !== (original.notes ?? '')) patch.notes = notes
    if (due !== (dueToDateKey(original.due) ?? '')) patch.due = due ? dateKeyToGoogleDue(due) : null
    if (!Object.keys(patch).length) return onClose()
    setSaving(true)
    setFailed(false)
    try {
      await onSave(task, patch)
      onClose()
    } catch {
      setSaving(false)
      setFailed(true)
    }
  }

  return <form className="inline-edit" aria-label={m.editTask}
    onSubmit={event => { event.preventDefault(); void save() }}
    onMouseDown={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.nativeEvent.isComposing || saving) return
      if (event.key === 'Escape') { event.preventDefault(); onClose() }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        event.currentTarget.requestSubmit()
      }
    }}>
    <input autoFocus required aria-label={m.taskTitle} value={title} onChange={event => setTitle(event.target.value)} disabled={saving} />
    {canEditNotes && <textarea rows={2} aria-label={m.notes} placeholder={m.addNotes} value={notes}
      onChange={event => setNotes(event.target.value)} disabled={saving} />}
    <div>
      <input type="date" aria-label={m.dueDate} value={due} onChange={event => setDue(event.target.value)} disabled={saving} />
      <button type="button" disabled={saving} onClick={onClose}>{m.cancelEdit}</button>
      <button type="submit" disabled={disabled || saving || !title.trim()}><Check size={16} />{m.saveEdit}</button>
    </div>
    {failed && <span role="alert">{m.couldNotSave}</span>}
  </form>
}
