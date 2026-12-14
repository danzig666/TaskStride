import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { messages, type AppLocale } from './i18n'
import type { TaskWithList } from './types/googleTasks'

interface Props {
  task: TaskWithList
  locale: AppLocale
  onSave: (task: TaskWithList, title: string) => Promise<void>
  onClose: () => void
}

export function InlineTaskEditor({ task, locale, onSave, onClose }: Props) {
  const m = messages[locale]
  const [original] = useState(task.title)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const cancelled = useRef(false)

  async function save(value: string) {
    if (cancelled.current || saving) return
    const title = value.trim()
    if (!title || title === original.trim() || title === task.title) return onClose()
    setSaving(true)
    setFailed(false)
    try {
      await onSave(task, title)
      onClose()
    } catch {
      setSaving(false)
      setFailed(true)
      toast.error(m.couldNotSave)
    }
  }

  return <>
    <input className="inline-title" autoFocus aria-label={m.taskTitle} defaultValue={original}
      readOnly={saving} aria-invalid={failed} onBlur={event => void save(event.currentTarget.value)}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing || saving) return
        if (event.key === 'Escape') {
          event.preventDefault()
          cancelled.current = true
          onClose()
        } else if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }} />
    {failed && <span className="title-error" role="alert">{m.couldNotSave}</span>}
  </>
}
