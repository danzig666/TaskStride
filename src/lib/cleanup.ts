import { isValid, parseISO } from 'date-fns'
import type { TaskWithList } from '../types/googleTasks'
import { localDateKey } from './dates'

export function deletionPlan(tasks: TaskWithList[], before: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(before) || !isValid(parseISO(before))) return []
  const eligible = new Set<string>()
  const parents = new Map<string, string>()
  for (const task of tasks) {
    if (task.parent) parents.set(task.id, task.parent)
    if (task.deleted || task.hidden || task.assignmentInfo) continue
    if (!task.updated) continue
    const updated = parseISO(task.updated)
    if (isValid(updated) && localDateKey(updated) < before) eligible.add(task.id)
  }
  // Google can cascade a parent deletion. Keep every ancestor of a retained task.
  for (const task of tasks) {
    if (eligible.has(task.id)) continue
    let parent = task.parent
    while (parent && eligible.delete(parent)) parent = parents.get(parent)
  }
  // Delete leaves first so a failure can stop the batch before deleting a parent.
  const children = new Map<string, TaskWithList[]>()
  for (const task of tasks) {
    if (task.parent && eligible.has(task.id)) {
      const group = children.get(task.parent) ?? []
      group.push(task)
      children.set(task.parent, group)
    }
  }
  const plan: TaskWithList[] = []
  function visit(task: TaskWithList) {
    for (const child of children.get(task.id) ?? []) visit(child)
    plan.push(task)
  }
  for (const task of tasks) {
    if (eligible.has(task.id) && (!task.parent || !eligible.has(task.parent))) visit(task)
  }
  return plan
}
