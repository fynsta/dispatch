// Google Tasks and Microsoft To Do as the tests and the demo (scripts/demo/providers/apis.mjs) have them: in memory, each
// account's lists and tasks, answered as the APIs answer what gtasks.js and mstodo.js ask. `answer(url, init, email)` gives
// a Response for one of their requests, or null for any other; `email` is whose token it carries. Gmail's threads, which a
// task Gmail made links to, give the Message-ID of their last message from `threads` (by thread ID).

const json = (body, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const notFound = () => json({ error: { code: 'ErrorItemNotFound', message: 'Not found.' } }, 404)

export function fakeTasks({ now = () => new Date() } = {}) {
  let ids = 0
  const id = (prefix) => `${prefix}${++ids}`
  const google = new Map()
  const microsoft = new Map()
  const threads = new Map()
  const of = (book, email) => {
    if (!book.has(email)) book.set(email, { lists: [], tasks: new Map(), log: new Map(), seq: 0 })
    return book.get(email)
  }

  /**
   * Adds a list to an account's Google Tasks: { title, tasks: [{ title, notes, due (YYYY-MM-DD), done, steps: [task], thread,
   * subject, assigned }] }, `thread` a Gmail thread a task links to, as one made with Add to Tasks; `assigned` where one
   * assigned to the account came from ('DOCUMENT' or 'SPACE'), listed only when asked for. Returns the list's ID.
   */
  function addGoogle(email, { title, tasks = [] }) {
    const account = of(google, email)
    const list = { id: id('gl'), title, etag: id('e') }
    account.lists.push(list)
    account.tasks.set(list.id, [])
    const put = (t, parent) => {
      const task = {
        id: id('gt'),
        title: t.title,
        notes: t.notes,
        status: t.done ? 'completed' : 'needsAction',
        ...(t.done && { completed: now().toISOString() }),
        ...(t.due && { due: `${t.due}T00:00:00.000Z` }),
        ...(parent && { parent }),
        ...(t.thread && { links: [{ type: 'email', description: t.subject ?? t.title, link: `https://mail.google.com/mail/#all/${t.thread}` }] }),
        ...(t.assigned && { assignmentInfo: { surfaceType: t.assigned } }),
        updated: now().toISOString(),
      }
      account.tasks.get(list.id).push(task)
      for (const step of t.steps ?? []) put(step, task.id)
    }
    tasks.forEach((t) => put(t))
    return list.id
  }

  /**
   * Adds a list to an account's To Do: { name, flagged, tasks: [{ title, notes, due, done, important, steps: [{ title,
   * done }], messageId, subject, recurrence }] }, `recurrence` as Graph gives it; `flagged` makes it Flagged email.
   * Returns the list's ID.
   */
  function addMicrosoft(email, { name, flagged = false, tasks = [] }) {
    const account = of(microsoft, email)
    const list = { id: id('ml'), displayName: name, isOwner: true, wellknownListName: flagged ? 'flaggedEmails' : 'none' }
    account.lists.push(list)
    account.tasks.set(list.id, [])
    account.log.set(list.id, [])
    for (const t of tasks) {
      account.tasks.get(list.id).push({
        id: id('mt'),
        title: t.title,
        body: { content: t.notes ?? '', contentType: 'text' },
        importance: t.important ? 'high' : 'normal',
        status: t.done ? 'completed' : 'notStarted',
        ...(t.done && { completedDateTime: { dateTime: now().toISOString().replace('Z', '0000'), timeZone: 'UTC' } }),
        ...(t.due && { dueDateTime: { dateTime: `${t.due}T00:00:00.0000000`, timeZone: 'UTC' } }),
        ...(t.recurrence && { recurrence: t.recurrence }),
        createdDateTime: now().toISOString(),
        lastModifiedDateTime: now().toISOString(),
        checklistItems: (t.steps ?? []).map((s) => ({ id: id('mc'), displayName: s.title, isChecked: Boolean(s.done), createdDateTime: now().toISOString() })),
        linkedResources: t.messageId ? [{ id: id('mr'), applicationName: 'Dispatch', displayName: t.subject ?? t.title, externalId: t.messageId }] : [],
      })
    }
    return list.id
  }

  const read = (init) => (init?.body ? JSON.parse(init.body) : {})

  function answerGoogle(url, init, email) {
    const account = of(google, email)
    const method = init?.method ?? 'GET'
    const path = decodeURIComponent(url.pathname.replace(/^\/tasks\/v1\//, ''))
    if (path === 'users/@me/lists') return json({ items: account.lists })
    const match = path.match(/^lists\/([^/]+)\/tasks(?:\/([^/]+))?(\/move)?$/)
    const list = match && account.tasks.get(match[1])
    if (!list) return notFound()
    const task = match[2] && list.find((t) => t.id === match[2] && !t.deleted)
    const touch = (t) => (t.updated = now().toISOString())
    // Google gives a list a new etag when a task in it is added, moved, ticked off or deleted, not when one is edited.
    const stir = () => (account.lists.find((l) => l.id === match[1]).etag = id('e'))
    if (!match[2] && method === 'GET') {
      const since = url.searchParams.get('updatedMin')
      const deleted = url.searchParams.get('showDeleted') === 'true'
      const assigned = url.searchParams.get('showAssigned') === 'true'
      const completed = url.searchParams.get('showCompleted') !== 'false'
      return json({ items: list.filter((t) => (!since || t.updated >= since) && (deleted || !t.deleted) && (assigned || !t.assignmentInfo) && (completed || t.status !== 'completed')) })
    }
    if (!match[2] && method === 'POST') {
      const made = { id: id('gt'), status: 'needsAction', ...read(init), ...(url.searchParams.get('parent') && { parent: url.searchParams.get('parent') }), updated: now().toISOString() }
      if (made.status === 'completed') made.completed = now().toISOString()
      list.push(made)
      stir()
      return json(made)
    }
    if (!task) return notFound()
    // Google leaves `updated` as it was when a task moves.
    if (match[3]) {
      if (url.searchParams.get('parent')) task.parent = url.searchParams.get('parent')
      else delete task.parent
      stir()
      return json(task)
    }
    if (method === 'PATCH') {
      const body = read(init)
      if (body.status && body.status !== task.status) stir()
      Object.assign(task, body)
      if (body.status === 'completed' && !task.completed) task.completed = now().toISOString()
      if (body.status === 'needsAction') delete task.completed
      if (body.due === null) delete task.due
      touch(task)
      return json(task)
    }
    if (method === 'DELETE') {
      for (const t of list) if (t === task || t.parent === task.id) (t.deleted = true), touch(t)
      stir()
      return json({}, 204)
    }
    return json(task)
  }

  function answerGmail(url) {
    const thread = url.pathname.match(/\/threads\/([^/]+)$/)?.[1]
    if (!thread || !threads.has(thread)) return notFound()
    return json({ id: thread, messages: [{ id: 'm1', payload: { headers: [{ name: 'Message-ID', value: threads.get(thread) }] } }] })
  }

  function answerMicrosoft(url, init, email) {
    const account = of(microsoft, email)
    const method = init?.method ?? 'GET'
    const path = decodeURIComponent(url.pathname.replace(/^\/v1\.0\//, ''))
    if (path === 'me/todo/lists') return json({ value: account.lists })
    const match = path.match(/^me\/todo\/lists\/([^/]+)\/tasks(?:\/(delta|[^/]+))?(?:\/checklistItems(?:\/([^/]+))?|\/(attachments)(?:\/([^/]+))?)?$/)
    const list = match && account.tasks.get(match[1])
    if (!list) return notFound()
    const log = account.log.get(match[1])
    const changed = (taskId, removed = false) => log.push({ seq: ++account.seq, id: taskId, removed })
    const deltaLink = () => `https://graph.microsoft.com/v1.0/me/todo/lists/${match[1]}/tasks/delta?$deltatoken=${account.seq}`
    if (match[2] === 'delta') {
      const token = url.searchParams.get('$deltatoken')
      if (token === null) return json({ value: list.map((t) => ({ id: t.id })), '@odata.deltaLink': deltaLink() })
      const since = log.filter((l) => l.seq > Number(token))
      const value = [...new Map(since.map((l) => [l.id, l])).values()].map((l) => (l.removed ? { id: l.id, '@removed': { reason: 'deleted' } } : { id: l.id }))
      return json({ value, '@odata.deltaLink': deltaLink() })
    }
    if (match[4] === 'attachments') {
      const task = list.find((t) => t.id === match[2])
      if (!task) return notFound()
      task.attachments ??= []
      if (match[5]) {
        const file = task.attachments.find((f) => f.id === match[5])
        if (!file) return notFound()
        if (method === 'DELETE') {
          task.attachments = task.attachments.filter((f) => f !== file)
          task.hasAttachments = task.attachments.length > 0
          return json({}, 204)
        }
        return json(file)
      }
      if (method === 'POST') {
        const body = read(init)
        const file = { id: id('ma'), size: Buffer.from(body.contentBytes, 'base64').length, ...body }
        task.attachments.push(file)
        task.hasAttachments = true
        return json(file, 201)
      }
      return json({ value: task.attachments.map(({ contentBytes, ...file }) => file) })
    }
    const isChecklist = path.includes('/checklistItems')
    if (!match[2]) {
      if (method === 'GET') return json({ value: list })
      const body = read(init)
      const made = { id: id('mt'), status: 'notStarted', importance: 'normal', checklistItems: [], linkedResources: [], createdDateTime: now().toISOString(), ...body }
      made.linkedResources = (made.linkedResources ?? []).map((r) => ({ id: id('mr'), ...r }))
      if (made.status === 'completed') made.completedDateTime = { dateTime: now().toISOString().replace('Z', '0000'), timeZone: 'UTC' }
      list.push(made)
      changed(made.id)
      return json(made, 201)
    }
    const task = list.find((t) => t.id === match[2])
    if (!task) return notFound()
    if (isChecklist) {
      if (!match[3] && method === 'POST') {
        const item = { id: id('mc'), createdDateTime: now().toISOString(), isChecked: false, ...read(init) }
        task.checklistItems.push(item)
        changed(task.id)
        return json(item, 201)
      }
      const item = task.checklistItems.find((i) => i.id === match[3])
      if (!item) return notFound()
      if (method === 'DELETE') task.checklistItems = task.checklistItems.filter((i) => i !== item)
      else Object.assign(item, read(init), read(init).isChecked ? { checkedDateTime: now().toISOString() } : {})
      changed(task.id)
      return method === 'DELETE' ? json({}, 204) : json(item)
    }
    if (method === 'PATCH') {
      const body = read(init)
      const finished = body.status === 'completed' && task.status !== 'completed'
      Object.assign(task, body)
      if (body.status === 'completed') task.completedDateTime = { dateTime: now().toISOString().replace('Z', '0000'), timeZone: 'UTC' }
      // To Do makes the next of a repeating task itself, due as far on as the pattern says, and the one done repeats no more.
      if (finished && task.recurrence?.pattern) {
        const { type, interval = 1 } = task.recurrence.pattern
        const due = new Date(`${(task.dueDateTime?.dateTime ?? now().toISOString()).slice(0, 10)}T00:00:00Z`)
        if (type === 'daily') due.setUTCDate(due.getUTCDate() + interval)
        else if (type === 'weekly') due.setUTCDate(due.getUTCDate() + 7 * interval)
        else due.setUTCMonth(due.getUTCMonth() + (type.endsWith('Yearly') ? 12 : 1) * interval)
        const next = { ...structuredClone(task), id: id('mt'), status: 'notStarted', dueDateTime: { dateTime: `${due.toISOString().slice(0, 10)}T00:00:00.0000000`, timeZone: 'UTC' }, createdDateTime: now().toISOString() }
        delete next.completedDateTime
        delete task.recurrence
        list.push(next)
        changed(next.id)
      }
      if (body.status === 'notStarted') delete task.completedDateTime
      changed(task.id)
      return json(task)
    }
    if (method === 'DELETE') {
      list.splice(list.indexOf(task), 1)
      changed(task.id, true)
      return json({}, 204)
    }
    return json(task)
  }

  /** A Response for a request of gtasks.js or mstodo.js, or the Gmail thread it asks for; null for anything else. */
  function answer(url, init, email) {
    if (url.host === 'tasks.googleapis.com') return answerGoogle(url, init, email)
    if (url.host === 'gmail.googleapis.com' && url.pathname.includes('/threads/')) return answerGmail(url)
    if (url.host === 'graph.microsoft.com' && url.pathname.startsWith('/v1.0/me/todo/')) return answerMicrosoft(url, init, email)
    return null
  }

  return { addGoogle, addMicrosoft, threads, google, microsoft, answer }
}
