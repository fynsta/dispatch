// Files on tasks (TASKS.md): a task on this Mac and one on a CalDAV list each get a file from the page's Files, with the
// paperclip on their rows; one is taken away with ×. The seed is tasks.seed.json's: tasks on this Mac and a list on
// Radicale beside the account's calendar.
async ({ sleep, until, $, say, press, keydown, click, button }) => {
  const seen = []
  const body = document.body
  const rows = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
  const task = (title) => [...document.querySelectorAll('.tasks-list .task')].find((t) => t.querySelector('.task-title')?.textContent.includes(title))
  const files = () => [...document.querySelectorAll('.task-files .file-card-name')].map((f) => f.textContent.replace(/\s+/g, ' ').trim())
  const clips = () => [...document.querySelectorAll('.tasks-list .task')].filter((t) => t.querySelector('svg.lucide-paperclip')).map((t) => t.querySelector('.task-title').textContent)
  // The file picker the page's Add a file opens, answered with these files as picking them would.
  const pick = (...names) => {
    const input = $('.task-files input[type=file]')
    input.click = () => {
      const list = new DataTransfer()
      for (const n of names) list.items.add(new File([`Contents of ${n}`], n, { type: n.endsWith('.pdf') ? 'application/pdf' : 'text/plain' }))
      input.files = list.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }

  await say('Tasks keep files now', 1800)
  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await until('the tasks', () => rows().length, 45000).catch(() => null)
  await click(button(/^All lists/))
  await sleep(1500)

  await say('A task’s page has Files')
  await click(task('Make the passport appointment'))
  await until('the files', () => $('.task-files'), 45000).catch(() => null)
  await sleep(900)
  seen.push(`before: ${files().length} files`)
  pick('passport-photo.pdf')
  await say('Add a file opens the picker; this task is kept on this Mac')
  await click(button(/Add a file/))
  await until('a file', () => files().length, 45000).catch(() => null)
  await sleep(1500)
  seen.push(`this Mac: ${files()}`)

  await say('The same on a list your server keeps: the file goes into the task itself')
  await click(task('Slides for the offsite'))
  await sleep(1200)
  pick('offsite-slides.pdf', 'agenda.txt')
  await click(button(/Add a file/))
  await until('two files', () => files().length === 2, 45000).catch(() => null)
  await sleep(1800)
  seen.push(`CalDAV: ${files()}`)
  seen.push(`paperclips: ${clips()}`)
  await say('A paperclip marks a task that has files', 2400)

  await say('× takes one away')
  await click($('.task-files .file-card-tool'))
  await until('one file', () => files().length === 1, 45000).catch(() => null)
  await sleep(1600)
  seen.push(`after ×: ${files()}`)
  return seen
}
