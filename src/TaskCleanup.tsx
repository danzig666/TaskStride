import { useMemo, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { messages, type AppLocale } from './i18n'
import { deletionPlan } from './lib/cleanup'
import type { TaskWithList } from './types/googleTasks'

interface Props {
  tasks: TaskWithList[]
  locale: AppLocale
  status?: { message: string; failed: boolean }
  disabled: boolean
  onDelete: (before: string) => void
}

export function TaskCleanup({ tasks, locale, disabled, status, onDelete }: Props) {
  const m = messages[locale]
  const [before, setBefore] = useState('')
  const count = useMemo(() => deletionPlan(tasks, before).length, [tasks, before])
  return <>
    <details className="cleanup">
      <summary>{m.cleanup}</summary>
      <p><strong>{m.backupWarning}</strong> {m.cleanupScope}</p>
      <label>{m.beforeDate}<input type="date" required value={before} onChange={event => setBefore(event.target.value)} /></label>
      <button className="danger-button" disabled={disabled || !count} onClick={() => onDelete(before)}>
        <Trash2 /> {m.deleteCount.replace('{count}', String(count))}
      </button>
    </details>
    {status && <p role={status.failed ? 'alert' : 'status'} className={status.failed ? 'danger-text' : ''}>{status.message}</p>}
  </>
}
