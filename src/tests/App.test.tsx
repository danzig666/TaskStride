import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { GoogleApiError } from '../api/googleTasks'
import { useUiStore } from '../store/uiStore'

vi.mock('../db/cache', () => ({ cacheSnapshot: vi.fn(), clearCache: vi.fn(), readSnapshot: vi.fn(async () => ({ lists: [], tasks: [] })), syncCacheVersion: '2' }))

// The demo repository is a module singleton, so each test gets its own copy of the seed data;
// otherwise a task renamed or deleted in one test changes what the next one sees.
const repositoryState = vi.hoisted(() => ({ current: undefined as unknown as object }))
vi.mock('../api/repository', async () => {
  const { MockTasksRepository } = await import('../api/mockTasks')
  repositoryState.current = new MockTasksRepository()
  const forward = { get: (_target: object, key: string | symbol) => { const value: unknown = Reflect.get(repositoryState.current, key); return typeof value === 'function' ? value.bind(repositoryState.current) : value } }
  return { mockMode: true, repository: new Proxy({}, forward) }
})

// A phone matches every max-width breakpoint the app asks about.
const mockPhone = () => vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: /max-width: (767|1279)px/.test(query), media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }))
// On a tablet the details panel is a side sheet, so the rest of the app stays reachable.
const mockTablet = () => vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query === '(max-width: 1279px)', media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }))
const overlayEntryIsCurrent = () => Boolean((window.history.state as { taskstrideOverlay?: boolean } | null)?.taskstrideOverlay)

const renderApp = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>)

describe('TaskStride UI', () => {
  beforeEach(async () => { const { MockTasksRepository } = await import('../api/mockTasks'); repositoryState.current = new MockTasksRepository(); localStorage.clear(); window.history.replaceState(null, '', '/'); useUiStore.setState({ activeView: 'all', selectedTaskId: undefined, theme: 'system', density: 'comfortable', horizon: 7, favoriteLists: [], locale: 'en' }) })
  afterEach(() => vi.restoreAllMocks())
  it('shows live progress while tasks are synchronizing', async () => { renderApp(); expect(await screen.findByRole('status', { name: 'Syncing…' })).toBeInTheDocument(); expect(await screen.findByRole('heading', { name: /^All tasks \(\d+\)$/ })).toBeInTheDocument() })
  it('opens on All tasks and keeps it first in navigation', async () => { renderApp(); expect(await screen.findByRole('heading', { name: /^All tasks \(\d+\)$/ })).toBeInTheDocument(); const buttons = screen.getByRole('navigation', { name: 'Smart views' }).querySelectorAll('button'); expect(buttons[0]).toHaveTextContent('All tasks') })
  it('quick-adds a task without opening its details', async () => { const user = userEvent.setup(); renderApp(); const input = await screen.findByRole('textbox', { name: 'Add a task' }); await waitFor(() => expect(input).toBeEnabled()); await user.type(input, 'Plan next week{Enter}'); expect(await screen.findByText('Plan next week')).toBeInTheDocument(); expect(screen.queryByRole('textbox', { name: 'Task details' })).not.toBeInTheDocument() })
  it('opens task details', async () => { const user = userEvent.setup(); renderApp(); await user.click(await screen.findByRole('button', { name: 'Task details: Review Q4 product brief' })); expect(screen.getByText('Task details')).toBeInTheDocument(); expect(screen.getByRole('textbox', { name: 'Task details' })).toHaveValue('Review Q4 product brief') })
  it('uses mobile browser history to close task details on Back', async () => { mockPhone(); const pushState = vi.spyOn(window.history, 'pushState'); const user = userEvent.setup(); renderApp(); await user.click(await screen.findByRole('button', { name: 'Task details: Review Q4 product brief' })); expect(pushState).toHaveBeenCalled(); expect(screen.getByText('Task details')).toBeInTheDocument(); window.dispatchEvent(new PopStateEvent('popstate', { state: null })); await waitFor(() => expect(screen.queryByText('Task details')).not.toBeInTheDocument()) })
  it('shows attached Gmail and generic links in task details', async () => { const user = userEvent.setup(); renderApp(); await user.click(await screen.findByRole('button', { name: 'Task details: Review Q4 product brief' })); const gmailLink = screen.getAllByRole('link', { name: /Product brief discussion/ }).find((item) => item.closest('.links-block')); expect(gmailLink).toHaveAttribute('href', 'https://mail.google.com/mail/#all/example'); expect(gmailLink).toHaveTextContent('Gmail'); expect(screen.getByRole('link', { name: /Product specification/ })).toHaveAttribute('href', 'https://example.com/specification') })
  it('shows the Google updated timestamp in task rows', async () => { renderApp(); const title = await screen.findByText('Review Q4 product brief'); expect(title.closest('article')).toHaveTextContent('Updated') })
  it('shows a clickable email icon and link text in the task row', async () => { renderApp(); const title = await screen.findByText('Review Q4 product brief'); const link = title.closest('article')?.querySelector<HTMLAnchorElement>('.task-email-link'); expect(link).toHaveAttribute('href', 'https://mail.google.com/mail/#all/example'); expect(link).toHaveAttribute('target', '_blank'); expect(link).toHaveTextContent('Product brief discussion') })
  it('opens search and finds cached tasks', async () => { const user = userEvent.setup(); renderApp(); await screen.findAllByText('Review Q4 product brief'); await user.keyboard('/'); const search = screen.getByPlaceholderText('Search title, notes, or list…'); await user.type(search, 'dentist'); expect(screen.getAllByText('Book dentist appointment').length).toBeGreaterThan(0) })
  it('opens settings and switches theme', async () => { const user = userEvent.setup(); renderApp(); await user.click(await screen.findByRole('button', { name: 'Settings' })); await user.selectOptions(screen.getByLabelText('Theme'), 'dark'); await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark')) })
  it('keeps the composer out of the way on phones until the add button is pressed', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query === '(max-width: 767px)', media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }))
    const user = userEvent.setup()
    const { container } = renderApp()
    await screen.findByText('Review Q4 product brief')

    expect(container.querySelector('.app')).toHaveAttribute('data-composer', 'closed')
    await user.click(screen.getByRole('button', { name: 'Show the task composer' }))

    expect(container.querySelector('.app')).toHaveAttribute('data-composer', 'open')
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Add a task' })).toHaveFocus())
  })

  it('reorders from the whole row and keeps a keyboard-only activator', async () => {
    renderApp()
    const title = await screen.findByText('Review Q4 product brief')
    const row = title.closest('article')

    expect(row?.querySelector('.drag-handle')).toBeNull()
    expect(row?.closest('.sortable-task')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Reorder Review Q4 product brief' })).toHaveClass('drag-keyboard')
  })

  it('saves only changed fields from the list and cancels an edit with Escape', async () => {
    const user = userEvent.setup()
    const repo = repositoryState.current as import('../api/mockTasks').MockTasksRepository
    const patch = vi.spyOn(repo, 'patchTask')
    renderApp()
    await user.click(await screen.findByText('Book dentist appointment'))
    const title = screen.getByLabelText('Task title')
    expect(title).toHaveFocus()
    await user.clear(title)
    await user.tab()
    expect(patch).not.toHaveBeenCalled()
    await user.click(screen.getByText('Book dentist appointment'))
    const field = screen.getByLabelText('Task title')
    await user.clear(field)
    await user.type(field, 'Dental visit')
    await user.click(screen.getByText('Research weekend train routes'))
    expect(screen.getByLabelText('Task title')).toHaveValue('Research weekend train routes')
    expect(patch).toHaveBeenCalledWith('personal', 'p1', { title: 'Dental visit' })
    await user.keyboard('{Escape}')
    await user.click(await screen.findByRole('button', { name: 'Edit task: Dental visit' }))
    await user.type(screen.getByLabelText('Task title'), ' tomorrow{Escape}')
    expect(screen.getByText('Dental visit')).toBeInTheDocument()
    expect(patch).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('textbox', { name: 'Task details' })).not.toBeInTheDocument()
  })

  it('keeps an inline draft after a failed save on a completed task', async () => {
    const user = userEvent.setup()
    const repo = repositoryState.current as import('../api/mockTasks').MockTasksRepository
    vi.spyOn(repo, 'patchTask').mockRejectedValueOnce(new Error('Unavailable'))
    useUiStore.setState({ activeView: 'completed' })
    renderApp()
    await user.click(await screen.findByRole('button', { name: 'Edit task: Archive summer project notes' }))
    const input = screen.getByLabelText('Task title')
    await user.clear(input)
    await user.type(input, 'Keep this{Enter}')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(input).toHaveValue('Keep this')
    await user.click(input)
    await user.keyboard('{Enter}')
    expect(await screen.findByText('Keep this')).toBeInTheDocument()
  })

  it('keeps the partial deletion count and error in Settings after reopening it', async () => {
    const user = userEvent.setup()
    const repo = repositoryState.current as import('../api/mockTasks').MockTasksRepository
    vi.spyOn(repo, 'deleteTask').mockRejectedValueOnce(new GoogleApiError(403, 'denied'))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderApp()
    await screen.findByText('Review Q4 product brief')
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(screen.getByText('Delete old tasks'))
    await user.type(screen.getByLabelText('Last updated before'), '2099-01-01')
    await user.click(screen.getByRole('button', { name: 'Delete tasks (11)' }))
    const alert = await screen.findByRole('alert', {}, { timeout: 3000 })
    expect(alert).toHaveTextContent('Deleted 3 of 11')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Google denied access. (HTTP 403)')
  })

  it('cancels the entire cleanup if a task changed after the preview', async () => {
    const user = userEvent.setup()
    const repo = repositoryState.current as import('../api/mockTasks').MockTasksRepository
    const remove = vi.spyOn(repo, 'deleteTask')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderApp()
    await screen.findByText('Review Q4 product brief')
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(screen.getByText('Delete old tasks'))
    await user.type(screen.getByLabelText('Last updated before'), '2099-01-01')
    await repo.patchTask('personal', 'p2', { title: 'Edited elsewhere' })
    await user.click(screen.getByRole('button', { name: 'Delete tasks (11)' }))
    expect(await screen.findByText('Edited elsewhere', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()
  })

  it('imports only the tasks that are missing from the workspace', async () => {
    const user = userEvent.setup()
    renderApp()
    await screen.findByText('Review Q4 product brief')

    const backup = JSON.stringify({
      exportedAt: '2026-01-01T00:00:00.000Z',
      lists: [{ id: 'work', title: 'Work' }],
      tasks: [
        { id: 'w1', title: 'Review Q4 product brief', taskListId: 'work' },
        { title: 'Research weekend train routes', taskListId: 'personal', taskListTitle: 'Personal' },
        { title: 'Restored from backup', notes: 'Only this one is missing.', taskListId: 'work' },
      ],
    })
    await user.upload(screen.getByLabelText('Import tasks'), new File([backup], 'taskstride-export.json', { type: 'application/json' }))

    expect(await screen.findByText('Restored from backup', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getAllByText('Review Q4 product brief')).toHaveLength(1)
    expect(screen.getAllByText('Research weekend train routes')).toHaveLength(1)
  })

  it('completes, renames and deletes subtasks from the parent task', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByRole('button', { name: 'Task details: Review Q4 product brief' }))

    await user.click(screen.getByRole('button', { name: 'Complete Collect launch questions' }))
    expect(await screen.findByRole('button', { name: 'Mark incomplete Collect launch questions' })).toBeInTheDocument()

    const title = screen.getByRole('textbox', { name: 'Edit subtask: Collect launch questions' })
    await user.clear(title)
    await user.type(title, 'Collect launch blockers{Enter}')
    expect(await screen.findByRole('textbox', { name: 'Edit subtask: Collect launch blockers' })).toHaveValue('Collect launch blockers')

    await user.click(screen.getByRole('button', { name: 'Delete subtask: Check onboarding metrics' }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit subtask: Check onboarding metrics' })).not.toBeInTheDocument())
    // The parent's panel stays open throughout.
    expect(screen.getByRole('textbox', { name: 'Task details' })).toHaveValue('Review Q4 product brief')
  })

  it('adds a subtask without reloading or closing the panel', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByRole('button', { name: 'Task details: Review Q4 product brief' }))

    await user.type(screen.getByPlaceholderText('Add subtask'), 'Draft rollout plan{Enter}')

    expect(await screen.findByRole('textbox', { name: 'Edit subtask: Draft rollout plan' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Task details' })).toHaveValue('Review Q4 product brief')
  })

  it('opens a subtask and returns to its parent', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByRole('button', { name: 'Task details: Review Q4 product brief' }))

    await user.click(screen.getByRole('button', { name: 'Open subtask: Collect launch questions' }))
    expect(screen.getByRole('textbox', { name: 'Task details' })).toHaveValue('Collect launch questions')

    await user.click(screen.getByRole('button', { name: 'Review Q4 product brief' }))
    expect(screen.getByRole('textbox', { name: 'Task details' })).toHaveValue('Review Q4 product brief')
  })

  it('shows which kind of Google session is active', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    expect(screen.getByText('Google session').closest('.session-status')).toHaveTextContent('Demo data')
  })

  it('closes settings with Back instead of leaving the app', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    await waitFor(() => expect(overlayEntryIsCurrent()).toBe(true))

    window.history.back()

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument())
    expect(overlayEntryIsCurrent()).toBe(false)
  })

  it('closes the command menu and search with Back as well', async () => {
    const user = userEvent.setup()
    renderApp()
    await screen.findByText('Review Q4 product brief')

    await user.keyboard('{Control>}k{/Control}')
    expect(screen.getByRole('dialog', { name: 'Command menu' })).toBeInTheDocument()
    await waitFor(() => expect(overlayEntryIsCurrent()).toBe(true))
    window.history.back()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument())

    await user.keyboard('/')
    expect(screen.getByRole('dialog', { name: 'Search tasks' })).toBeInTheDocument()
    await waitFor(() => expect(overlayEntryIsCurrent()).toBe(true))
    window.history.back()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search tasks' })).not.toBeInTheDocument())
  })

  it('closes the topmost layer first when several are open', async () => {
    mockTablet()
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByRole('button', { name: 'Task details: Review Q4 product brief' }))
    await user.keyboard('/')
    expect(screen.getByRole('dialog', { name: 'Search tasks' })).toBeInTheDocument()
    await waitFor(() => expect(overlayEntryIsCurrent()).toBe(true))

    window.history.back()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search tasks' })).not.toBeInTheDocument())
    expect(screen.getByRole('textbox', { name: 'Task details' })).toBeInTheDocument()
    // The details panel is still open, so Back must still have something to close.
    await waitFor(() => expect(overlayEntryIsCurrent()).toBe(true))

    window.history.back()
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Task details' })).not.toBeInTheDocument())
  })

  it('closes the navigation menu when settings open from it', async () => {
    mockPhone()
    const user = userEvent.setup()
    const { container } = renderApp()
    await screen.findByText('Review Q4 product brief')
    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    expect(container.querySelector('.sidebar-open')).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'Settings' }))

    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    expect(container.querySelector('.sidebar-open')).toBeNull()
  })

  it('removes the Back step when a layer is closed from the interface', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    await waitFor(() => expect(overlayEntryIsCurrent()).toBe(true))

    await user.click(within(screen.getByRole('dialog', { name: 'Settings' })).getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(overlayEntryIsCurrent()).toBe(false))
  })

  it('searches without filtering the list behind the search dialog', async () => {
    const user = userEvent.setup()
    renderApp()
    await screen.findByText('Review Q4 product brief')
    await user.keyboard('/')
    await user.type(screen.getByPlaceholderText('Search title, notes, or list…'), 'dentist')
    await user.click(within(screen.getByRole('dialog', { name: 'Search tasks' })).getByRole('button', { name: 'Close' }))

    expect(screen.getByText('Review Q4 product brief')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Filter tasks…' })).toHaveValue('')
  })

  it('shows the version it was built as', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    expect(screen.getByRole('dialog', { name: 'Settings' })).toHaveTextContent(/TaskStride 1\.1\.0/)
  })

  it('switches the complete interface to Hungarian', async () => { const user = userEvent.setup(); renderApp(); await user.click(await screen.findByRole('button', { name: 'Settings' })); await user.selectOptions(screen.getByLabelText('Language'), 'hu'); expect(await screen.findByRole('heading', { name: /^Összes feladat \(\d+\)$/ })).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Beállítások' })).toBeInTheDocument() })
})
