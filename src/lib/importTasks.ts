import type { GoogleTaskList, TaskWithList } from '../types/googleTasks'
import { dueToDateKey } from './dates'

export interface ImportedList { id?: string; title: string }
export interface ImportedTask {
  id?: string
  title: string
  notes?: string
  due?: string
  status?: string
  completed?: string
  parent?: string
  position?: string
  deleted?: boolean
  hidden?: boolean
  taskListId?: string
  taskListTitle?: string
}
export interface ImportFile { lists: ImportedList[]; tasks: ImportedTask[] }

export interface ImportEntry {
  sourceId?: string
  parentSourceId?: string
  parentExistingId?: string
  title: string
  notes?: string
  due?: string
  completed: boolean
  completedAt?: string
  listTitle: string
  /** Set when the destination list already exists; otherwise the list is created first. */
  listId?: string
}
export interface ImportPlan {
  entries: ImportEntry[]
  newListTitles: string[]
  skipped: number
  total: number
}

export const fallbackImportListTitle = 'TaskStride import'

/** Accent- and case-insensitive comparison key, matching how search folds text. */
function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLocaleLowerCase()
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** Reads a TaskStride export, ignoring unknown fields and unusable records. */
export function parseImportFile(raw: unknown): ImportFile | null {
  if (!raw || typeof raw !== 'object') return null
  const source = raw as { lists?: unknown; tasks?: unknown }
  if (!Array.isArray(source.tasks)) return null

  const lists: ImportedList[] = []
  if (Array.isArray(source.lists)) {
    for (const item of source.lists) {
      if (!item || typeof item !== 'object') continue
      const record = item as { id?: unknown; title?: unknown }
      const title = asString(record.title)
      if (!title) continue
      lists.push({ id: asString(record.id), title })
    }
  }

  const tasks: ImportedTask[] = []
  for (const item of source.tasks) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const title = asString(record.title)
    if (!title) continue
    tasks.push({
      id: asString(record.id),
      title,
      notes: typeof record.notes === 'string' ? record.notes : undefined,
      due: asString(record.due),
      status: asString(record.status),
      completed: asString(record.completed),
      parent: asString(record.parent),
      position: asString(record.position),
      deleted: record.deleted === true,
      hidden: record.hidden === true,
      taskListId: asString(record.taskListId),
      taskListTitle: asString(record.taskListTitle),
    })
  }
  return { lists, tasks }
}

function contentKey(list: string, parent: string | undefined, task: ImportedTask) {
  return JSON.stringify([list, parent, fold(task.title), dueToDateKey(task.due)])
}

/** Reserve exact IDs first, then consume each content match at most once. */
export function planImport(file: ImportFile, existing: { lists: GoogleTaskList[]; tasks: TaskWithList[] }): ImportPlan {
  const titles = new Map(file.lists.map(list => [list.id, list.title]))
  const byId = new Map(existing.lists.map(list => [list.id, list]))
  const byTitle = new Map(existing.lists.map(list => [fold(list.title), list]))
  const live = existing.tasks.filter(task => !task.deleted && !task.hidden)
  const existingById = new Map(live.map(task => [task.id, task]))
  const source = new Map<string, ImportedTask>()
  for (const task of file.tasks) {
    if (task.id && !task.deleted && !task.hidden) source.set(task.id, task)
  }
  const available = new Map<string, TaskWithList[]>()
  for (const task of live) {
    if (source.has(task.id)) continue
    const key = contentKey(task.taskListId, task.parent, task)
    const group = available.get(key) ?? []
    group.push(task)
    available.set(key, group)
  }

  const newLists = new Map<string, string>()
  const entries: ImportEntry[] = []
  const matched = new Map<string, TaskWithList>()
  const planned = new Map<string, ImportEntry>()
  const anonymous = new Set<string>()
  const visited = new Set<ImportedTask>()
  function visit(task: ImportedTask) {
    if (visited.has(task) || task.deleted || task.hidden) return
    visited.add(task)
    if (task.id && source.get(task.id) !== task) return
    const exact = task.id && existingById.get(task.id)
    if (exact) {
      matched.set(exact.id, exact)
      return
    }

    const parent = task.parent ? source.get(task.parent) : undefined
    if (parent) visit(parent)
    const plannedParent = task.parent ? planned.get(task.parent) : undefined
    const existingParent = task.parent ? matched.get(task.parent) ?? existingById.get(task.parent) : undefined
    const title = (task.taskListId ? titles.get(task.taskListId) : undefined) ?? task.taskListTitle ?? existing.lists[0]?.title ?? fallbackImportListTitle
    const list = (task.taskListId ? byId.get(task.taskListId) : undefined) ?? byTitle.get(fold(title))
    const listId = plannedParent ? plannedParent.listId : existingParent?.taskListId ?? list?.id
    const listTitle = plannedParent?.listTitle ?? existingParent?.taskListTitle ?? list?.title ?? newLists.get(fold(title)) ?? title

    const key = contentKey(listId ?? listTitle, plannedParent?.sourceId ?? existingParent?.id, task)
    if (!task.id) {
      if (anonymous.has(key)) return
      anonymous.add(key)
    }
    const candidates = listId && !plannedParent ? available.get(key) : undefined
    // Older files without IDs use the original title and due date comparison.
    const index = candidates?.findIndex(item => !task.id || (
      (item.notes ?? '') === (task.notes ?? '') && item.status === (task.status ?? 'needsAction')
    )) ?? -1
    if (candidates && index >= 0) {
      const [match] = candidates.splice(index, 1)
      if (task.id) matched.set(task.id, match)
      return
    }
    if (!listId) newLists.set(fold(listTitle), listTitle)
    const entry: ImportEntry = {
      sourceId: task.id, parentSourceId: plannedParent?.sourceId, parentExistingId: existingParent?.id,
      title: task.title, notes: task.notes, due: task.due,
      completed: task.status === 'completed', completedAt: task.completed,
      listTitle, listId,
    }
    entries.push(entry)
    if (task.id) planned.set(task.id, entry)
  }

  for (const task of [...file.tasks].sort((a, b) => (a.position ?? '').localeCompare(b.position ?? ''))) visit(task)
  for (const list of file.lists) {
    if ((!list.id || !byId.has(list.id)) && !byTitle.has(fold(list.title)) && !newLists.has(fold(list.title))) {
      newLists.set(fold(list.title), list.title)
    }
  }
  return { entries, newListTitles: [...newLists.values()], skipped: file.tasks.length - entries.length, total: file.tasks.length }
}
