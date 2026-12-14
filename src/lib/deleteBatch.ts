import { GoogleApiError } from '../api/googleTasks'
import type { TaskRepository, TaskWithList } from '../types/googleTasks'

export interface BatchProgress {
  done: number
  missing: number
  retryMs: number
  error?: unknown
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
  report({ done, missing, retryMs: 0 })
  for (const level of deletionLevels(plan)) {
    for (let offset = 0; offset < level.length;) {
      const pending = level.slice(offset, offset + size).map(task => ({ task, attempt: 0 }))
      offset += pending.length
      while (pending.length) {
        // After throttling, even outstanding retries run one at a time.
        const batch = pending.splice(0, size)
        const results = await Promise.allSettled(batch.map(({ task }) => repository.deleteTask(task.taskListId, task.id)))
        let retryMs = 0
        let failure: Error | undefined
        for (const [index, result] of results.entries()) {
          if (result.status === 'fulfilled') { done++; continue }
          const error: unknown = result.reason
          if (error instanceof GoogleApiError && error.status === 404) { missing++; continue }
          const { task, attempt } = batch[index]
          if (temporary(error) && attempt < 4 && error.retryAfterMs <= 60000) {
            retryMs = Math.max(retryMs, error.retryAfterMs, 1000 * 2 ** attempt)
            pending.push({ task, attempt: attempt + 1 })
            if (error.rateLimited) size = 1
          } else {
            failure ??= error instanceof Error ? error : new Error()
          }
        }
        if (failure) return { done, missing, retryMs: 0, error: failure }
        if (retryMs) {
          report({ done, missing, retryMs })
          await new Promise(resolve => setTimeout(resolve, retryMs))
        }
        report({ done, missing, retryMs: 0 })
      }
    }
  }
  return { done, missing, retryMs: 0 }
}
