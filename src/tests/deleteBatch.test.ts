import { afterEach, expect, it, vi } from 'vitest'
import { GoogleApiError, GoogleTasksRepository } from '../api/googleTasks'
import { deleteBatch } from '../lib/deleteBatch'
import type { TaskWithList } from '../types/googleTasks'

const task = (id: string, parent?: string): TaskWithList => ({
  id, parent, title: id, status: 'needsAction', position: id, taskListId: 'work', taskListTitle: 'Work',
})

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('bounds concurrency and waits for every descendant before starting its parent', async () => {
  let active = 0
  let peak = 0
  const finished = new Set<string>()
  const plan = Array.from({ length: 10 }, (_, i) => task(String(i), 'p'))
  plan.push(task('p', 'root'), task('root'))
  const result = await deleteBatch(plan, {
    async deleteTask(_, id) {
      if (id === 'p') expect(finished.size).toBe(10)
      if (id === 'root') expect(finished.has('p')).toBe(true)
      peak = Math.max(peak, ++active)
      await Promise.resolve()
      active--
      finished.add(id)
    },
  }, vi.fn())
  expect(result.done).toBe(12)
  expect(peak).toBe(4)
})

it('honours Retry-After and retries only the throttled request', async () => {
  vi.useFakeTimers()
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }),
      { status: 403, headers: { 'Retry-After': '3' } }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  const report = vi.fn()
  const result = deleteBatch([task('a'), task('b')], new GoogleTasksRepository(() => 'token'), report)
  await vi.advanceTimersByTimeAsync(2999)
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(report).toHaveBeenCalledWith({ done: 1, missing: 0, retryMs: 3000 })
  await vi.advanceTimersByTimeAsync(1)
  expect((await result).done).toBe(2)
  expect(fetchMock.mock.calls[2][0]).toMatch(/tasks\/a$/)
})

it('counts already missing tasks separately and stops before a failed child’s parent', async () => {
  const remove = vi.fn().mockRejectedValueOnce(new GoogleApiError(404, 'missing'))
    .mockRejectedValueOnce(new GoogleApiError(403, 'denied')).mockResolvedValue(undefined)
  const result = await deleteBatch([task('a'), task('b', 'p'), task('c'), task('p')], { deleteTask: remove }, vi.fn())
  expect(result).toMatchObject({ done: 1, missing: 1, error: { status: 403 } })
  expect(remove).toHaveBeenCalledTimes(3)
})

it.each([0, 429, 503])('limits retries on persistent error %i', async status => {
  vi.useFakeTimers()
  const remove = vi.fn().mockRejectedValue(new GoogleApiError(status, 'failed'))
  const result = deleteBatch([task('a')], { deleteTask: remove }, vi.fn())
  await vi.runAllTimersAsync()
  expect(await result).toMatchObject({ done: 0, error: { status } })
  expect(remove).toHaveBeenCalledTimes(5)
})
