import { GoogleApiError } from '../api/googleTasks'
import type { TaskRepository, TaskWithList } from '../types/googleTasks'

export interface BatchProgress {
  done: number
  missing: number
  retryMs: number
  error?: unknown
  throttled?: boolean
}

// deletionPlan places children first. Only tasks at the same height can run together.
function deletionLevels(plan: TaskWithList[]) {
  const heights = new Map<string, number>()
  const levels: TaskWithList[][] = []
  for (const task of plan) {
    const height = heights.get(task.id) ?? 0
    const level = levels[height] ??= []
    level.push(task)
    if (task.parent) heights.set(task.parent, Math.max(height + 1, heights.get(task.parent) ?? 0))
  }
  return levels
}

function temporary(error: unknown): error is GoogleApiError {
  return error instanceof GoogleApiError &&
    (error.rateLimited || [0, 408, 500, 502, 503, 504].includes(error.status))
}

export async function deleteBatch(plan: TaskWithList[], repository: Pick<TaskRepository, 'deleteTask'>,
  report: (progress: BatchProgress) => void): Promise<BatchProgress> {
  let done = 0
  let missing = 0
  let size = 4
  let nextRequest = 0
  report({ done, missing, retryMs: 0 })
  for (const level of deletionLevels(plan)) {
    for (let offset = 0; offset < level.length;) {
      const pending = level.slice(offset, offset + size).map(task => ({ task, attempt: 0 }))
      offset += pending.length
      while (pending.length) {
        // After throttling, even outstanding retries run one at a time.
        // After a limit, spread subsequent requests out instead of sending another burst.
        const pause = nextRequest - Date.now()
        if (pause > 0) await new Promise(resolve => setTimeout(resolve, pause))
        if (size === 1) nextRequest = Date.now() + 600
        const batch = pending.splice(0, size)
        const results = await Promise.allSettled(batch.map(({ task }) => repository.deleteTask(task.taskListId, task.id)))
        const previouslyDeleted = done
        let retryMs = 0
        let throttled = false
        let failure: Error | undefined
        for (const [index, result] of results.entries()) {
          if (result.status === 'fulfilled') { done++; continue }
          const error: unknown = result.reason
          if (error instanceof GoogleApiError && error.status === 404) { missing++; continue }
          const { task, attempt } = batch[index]
          // A generic 403 after successful batches may be a short-lived quota.
          // Give it one cooldown only. Explicit permission and daily limits stop immediately.
          const probe = error instanceof GoogleApiError && error.ambiguousForbidden && previouslyDeleted > 0 && attempt === 0
          if (error instanceof GoogleApiError && (temporary(error) || probe) && attempt < 4 && error.retryAfterMs <= 120000) {
            let delay = 1000 * 2 ** attempt
            if (error.rateLimited || probe) {
              size = 1
              throttled ||= error.rateLimited
              // Allow a minute-long quota window to roll over if no delay was supplied.
              delay = error.retryAfterMs || (attempt === 0 ? 65000 : 15000 * 2 ** (attempt - 1))
            }
            retryMs = Math.max(retryMs, error.retryAfterMs, delay)
            pending.push({ task, attempt: attempt + 1 })
          } else {
            failure ??= error instanceof Error ? error : new Error()
          }
        }
        if (failure) return { done, missing, retryMs: 0, error: failure }
        if (retryMs) {
          const deadline = Date.now() + retryMs
          while (retryMs > 0) {
            report({ done, missing, retryMs, throttled })
            await new Promise(resolve => setTimeout(resolve, Math.min(1000, retryMs)))
            retryMs = deadline - Date.now()
          }
        }
        report({ done, missing, retryMs: 0 })
      }
    }
  }
  return { done, missing, retryMs: 0 }
}
