import { describe, expect, it } from 'vitest'
import { deletionPlan } from '../lib/cleanup'
import type { TaskWithList } from '../types/googleTasks'

const task = (id: string, patch: Partial<TaskWithList> = {}): TaskWithList => ({
  id, title: id, status: 'completed', position: id, taskListId: 'work', taskListTitle: 'Work',
  completed: '2021-01-01T12:00:00Z', updated: '2021-01-01', ...patch,
})

describe('bulk deletion', () => {
  it('excludes the cutoff, missing dates, invalid dates and assigned tasks', () => {
    const tasks = [task('old'), task('today', { updated: '2021-01-02' }),
      task('later', { updated: '2021-02-01' }), task('none', { updated: undefined }),
      task('invalid', { updated: '2020-02-31' }), task('assigned', { assignmentInfo: {} })]
    expect(deletionPlan(tasks, '2021-01-02')).toEqual([tasks[0]])
    expect(deletionPlan(tasks, '')).toEqual([])
    expect(deletionPlan(tasks, '2021-02-30')).toEqual([])
  })

  it('uses the local update day for both open and completed tasks regardless of due or completion date', () => {
    const updated = new Date(2021, 0, 1, 23, 59).toISOString()
    const tasks = [task('done', { updated }), task('open', { status: 'needsAction', updated, due: '2030-01-01' }),
      task('recent', { updated: new Date(2021, 0, 2).toISOString() })]
    expect(deletionPlan(tasks, '2021-01-02')).toEqual(tasks.slice(0, 2))
  })

  it('keeps ancestors of retained subtasks and processes eligible children first', () => {
    const tasks = [task('parent'), task('child', { parent: 'parent' }), task('other', { parent: 'parent' })]
    expect(deletionPlan(tasks, '2022-01-01')).toEqual([tasks[1], tasks[2], tasks[0]])
    tasks.push(task('keep', { parent: 'child', updated: undefined }))
    expect(deletionPlan(tasks, '2022-01-01')).toEqual([tasks[2]])
  })
})
