import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, emit, mail, message, Refusal, type Call, type FakeServer } from '../../test/fake-backend'
import { framed } from '../../test/frames'
import { me, inbox, start, rows, subjects, selected, title, press, reading, paletteItems, field, body, header, palette, runCommand, typeInPalette, sheet, sidebar, sidebarRow, railItem, toasted, searchField, dragTo } from '../../test/app'
import type { Summary } from '../../server/api/mail.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('feeds', () => {
  const blog = { name: 'A Blog', address: 'https://blog.example/feed.xml' }
  const plainFeed = { id: 'f2', url: 'https://plain.example/rss', title: 'Plain' }

  const post = (subject: string, fields: Partial<Summary> = {}) => mail({ accountId: 'feeds', folder: 'f1', feed: 'f1', from: blog, to: [], subject, ...fields })
  const numberedPost = (n: number, date: string) => post(`Post ${n}`, { link: `https://blog.example/${n}`, date })
  const plainPost = (date: string) => post('Plain post', { folder: 'f2', feed: 'f2', from: { name: 'Plain', address: plainFeed.url }, date })

  function feedsOn() {
    const server = inbox()
    server.settings.feeds = true
    return server
  }
  function blogWith(...posts: Summary[]) {
    const server = feedsOn()
    server.feeds = [{ id: 'f1', url: blog.address, title: 'A Blog' }]
    server.mail.push(...posts)
    return server
  }
  function withFeed() {
    const server = blogWith(post('New post', { link: 'https://blog.example/new', date: day(15) }), post('Old post', { link: 'https://blog.example/old', seen: true, date: day(9) }))
    setNewPostBody(server, '<p>The post</p>')
    return server
  }
  const setNewPostBody = (server: FakeServer, html: string) =>
    server.bodies.set(server.mail.find((m) => m.subject === 'New post')!.messageId!, { html, link: 'https://blog.example/new' })
  const withThreePosts = () => blogWith(...[1, 2, 3].map((n) => numberedPost(n, day(10 + n))))
  function toFeeds() {
    const feeds = within(document.querySelector<HTMLElement>('.section-rail')!).queryByRole('button', { name: /^Feeds/ })
    if (feeds && !screen.queryByRole('navigation', { name: 'Feeds' })) fireEvent.click(feeds)
  }
  const feedRows = () => (toFeeds(), [...(screen.queryByRole('navigation', { name: 'Feeds' })?.querySelectorAll<HTMLElement>('.sidebar-list .item') ?? [])])
  const feedItems = () => feedRows().map((item) => item.textContent)
  const feedRow = (name: string) => feedRows().find((item) => item.querySelector('.name')?.textContent === name)!
  const openFeed = (name: string) => fireEvent.click(feedRow(name))
  async function openBlog() {
    openFeed('A Blog')
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Old post']))
  }
  const menuItem = (name: string) => screen.getByRole('menuitem', { name })
  const menuItems = () => screen.getAllByRole('menuitem').map((b) => b.textContent)
  function chooseInMenuOf(feed: string, item: string) {
    fireEvent.contextMenu(feedRow(feed))
    fireEvent.click(menuItem(item))
  }
  function answerPalette(placeholder: string, text: string) {
    fireEvent.keyDown(typeInPalette(placeholder, text), { key: 'Enter' })
  }
  const articleShown = () => framed(reading()?.querySelector('iframe'))
  const inFeeds = () => (toFeeds(), within(sidebar()!))
  const railNames = () => [...document.querySelectorAll('.section-rail-label')].map((n) => n.textContent)
  const accountHeads = () => [...sidebar()!.querySelectorAll('.nav-group:not(.sidebar-together) .nav-group-head .name')].map((n) => n.textContent)

  it('has feeds only while Settings has them on', async () => {
    const server = await start()
    expect(railNames()).not.toContain('Feeds')
    press('k', { metaKey: true })
    const palette = screen.getByPlaceholderText('Type a command or folder…')
    await userEvent.type(palette, 'feed')
    expect(screen.queryByText('Subscribe to a feed')).toBeNull()
    await userEvent.type(palette, '{Enter}')
    expect(server.requests('POST settings').at(-1)?.body).toEqual({ feeds: true })
    await waitFor(() => expect(railNames()).toContain('Feeds'))
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Feeds' }))
    expect(screen.getByRole('button', { name: /Import OPML/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('switch', { name: 'Feeds' }))
    await waitFor(() => expect(railNames()).not.toContain('Feeds'))
    expect(screen.queryByRole('button', { name: /Import OPML/ })).toBeNull()
  })

  it('keeps Mail’s search and Feeds’ open post while the other shows, without loading them again', async () => {
    await start(withFeed())
    press('/')
    await userEvent.type(searchField()!, 'lunch{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?']))
    await openBlog()
    press('o')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'New post' })).toBeInTheDocument())
    press('g')
    press('m')
    expect(title()).toBe('Search')
    expect(subjects()).toEqual(['Lunch on Friday?'])
    press('g')
    press('f')
    expect(screen.getByRole('heading', { name: 'New post' })).toBeInTheDocument()
  })

  it('suggests only searches made in Feeds', async () => {
    const server = withFeed()
    server.settings.searches = [{ id: 's1', name: 'Lunch', query: 'lunch' }]
    server.settings.recentSearches = ['numbers']
    await start(server)
    openFeed('A Blog')
    press('/')
    expect(document.querySelector('.search-saved')).toBeNull()
    await userEvent.type(searchField()!, 'post{Enter}')
    await waitFor(() => expect(server.settings.recentFeedSearches).toEqual(['post']))
    expect(server.settings.recentSearches).toEqual(['numbers'])
    press('Escape')
    press('/')
    expect([...document.querySelectorAll('.search-saved [role=option]')].map((o) => o.textContent)).toEqual(['post'])
  })

  it('opens the message of a notification clicked while Feeds show', async () => {
    const server = await start(withFeed())
    openFeed('A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    emit({ type: 'open', id: server.mail.find((m) => m.messageId === '<numbers@test>')!.id })
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Quarterly numbers' })).toBeInTheDocument())
    expect(title()).toBe('Inbox')
  })

  it('lists the feeds followed once turned on', async () => {
    const server = withFeed()
    server.settings.feeds = false
    await start(server)
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Feeds' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Feeds' }))
    await waitFor(() => expect(server.requests('POST settings').at(-1)?.body).toEqual({ feeds: true }))
    emit({ type: 'folders', accountId: 'feeds' })
    emit({ type: 'mail', accountId: 'feeds' })
    press('Escape')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'A Blog1']))
  })

  it('leaves the feed shown for the inbox when feeds are turned off', async () => {
    await start(withFeed())
    openFeed('A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Feeds' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Feeds' }))
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(railNames()).not.toContain('Feeds')
  })

  it('lists the feeds in a section of their own', async () => {
    await start(withFeed())
    expect(accountHeads()).toEqual(['me@example.com'])
    expect(subjects()).not.toContain('New post')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'A Blog1']))
    const divider = sidebar()!.querySelector('.feeds-divider')!
    expect(divider.previousElementSibling).toHaveTextContent('Starred')
    expect(divider.nextElementSibling).toHaveTextContent('A Blog')
    openFeed('A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    expect(subjects()).toEqual(['New post', 'Old post'])
    openFeed('All feeds')
    await waitFor(() => expect(title()).toBe('All feeds'))
    openFeed('Unread')
    await waitFor(() => expect(title()).toBe('Unread'))
    expect(subjects()).toEqual(['New post'])
  })

  it('goes to the feeds with G F, and back to the mail with G I', async () => {
    await start(withFeed())
    press('g')
    press('f')
    await waitFor(() => expect(title()).toBe('All feeds'))
    press('g')
    press('i')
    await waitFor(() => expect(title()).toBe('Inbox'))
  })

  const hourOf2026 = (hour: number) => new Date(Date.UTC(2026, 0, 1, hour)).toISOString()
  function longFeed(posts = 68, pageSize = 50) {
    const server = blogWith(...Array.from({ length: posts }, (_, i) => numberedPost(i + 1, hourOf2026(i + 1))))
    server.pageSize = pageSize
    return server
  }

  it('counts every item of a feed where it opens', async () => {
    const server = await start(longFeed(8, 5))
    openFeed('Unread')
    await waitFor(() => expect(subjects()[0]).toBe('Post 8'))
    expect(subjects()).toHaveLength(5)
    press('o')
    await waitFor(() => expect(reading()).toBeInTheDocument())
    expect(screen.getByText('1 of 8')).toBeInTheDocument()
    for (let n = 2; n <= 8; n++) {
      press('j')
      await waitFor(() => expect(document.querySelector('.position')).toHaveTextContent(`${n} of 8`))
    }
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Post 1' })).toBeInTheDocument())
    expect(server.requests('GET messages').filter((r) => r.params?.get('cursor'))).toHaveLength(1)
  })

  it('counts what is past the loaded page once', async () => {
    const server = await start(longFeed())
    openFeed('Unread')
    await waitFor(() => expect(subjects()).toHaveLength(50))
    press('o')
    for (let n = 2; n <= 6; n++) {
      press('j')
      await waitFor(() => expect(document.querySelector('.position')).toHaveTextContent(`${n} of 68`))
    }
    await waitFor(() => expect(server.mail.filter((m) => m.accountId === 'feeds' && m.seen)).toHaveLength(5))
    server.mail.push(numberedPost(69, hourOf2026(72)))
    emit({ type: 'mail', accountId: 'feeds' })
    await waitFor(() => expect(document.querySelector('.position')).toHaveTextContent(/^7 of/))
    expect(document.querySelector('.position')).toHaveTextContent('7 of 69')
  })

  it('keeps in Unread what was read there as the list refreshes, until it is shown again', async () => {
    const server = withThreePosts()
    server.settings.appearance = { readingPane: 'right' }
    await start(server)
    openFeed('Unread')
    await waitFor(() => expect(subjects()).toEqual(['Post 3', 'Post 2', 'Post 1']))
    press('o')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Post 3' })).toBeInTheDocument())
    press('j')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Post 2' })).toBeInTheDocument())
    await waitFor(() => expect(server.mail.filter((m) => m.accountId === 'feeds' && m.seen).map((m) => m.subject)).toEqual(['Post 2', 'Post 3']))
    server.mail.push(numberedPost(4, day(9)))
    emit({ type: 'mail', accountId: 'feeds' })
    await waitFor(() => expect(subjects()).toEqual(['Post 3', 'Post 2', 'Post 1', 'Post 4']))
    expect(selected()).toBe('Post 2')
    press('j')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Post 1' })).toBeInTheDocument())
    openFeed('A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    openFeed('Unread')
    await waitFor(() => expect(subjects()).toEqual(['Post 4']))
  })

  it('lists what comes while an item is read, which stays open', async () => {
    const server = withThreePosts()
    await start(server)
    openFeed('Unread')
    await waitFor(() => expect(subjects()).toEqual(['Post 3', 'Post 2', 'Post 1']))
    press('o')
    press('j')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Post 2' })).toBeInTheDocument())
    expect(screen.getByText('2 of 3')).toBeInTheDocument()
    server.mail.push(numberedPost(4, day(14)))
    emit({ type: 'mail', accountId: 'feeds' })
    await waitFor(() => expect(screen.getByText('3 of 4')).toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Post 2' })).toBeInTheDocument()
    press('j')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Post 1' })).toBeInTheDocument())
  })

  it('keeps the item read open in Unread on Refresh', async () => {
    const server = withThreePosts()
    await start(server)
    openFeed('Unread')
    await waitFor(() => expect(subjects()).toEqual(['Post 3', 'Post 2', 'Post 1']))
    press('o')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Post 3' })).toBeInTheDocument())
    press('j')
    await waitFor(() => expect(server.mail.filter((m) => m.accountId === 'feeds' && m.seen).map((m) => m.subject)).toEqual(['Post 2', 'Post 3']))
    runCommand('refresh')
    await waitFor(() => expect(server.requests('POST refresh')).toHaveLength(1))
    await waitFor(() => expect(server.requests('GET messages').at(-1)?.params?.get('folder')).toBe('unread'))
    expect(screen.getByRole('heading', { name: 'Post 2' })).toBeInTheDocument()
    expect(screen.getByText('2 of 3')).toBeInTheDocument()
  })

  it('lists what comes at the end of a feed oldest first', async () => {
    const server = longFeed(8, 5)
    server.settings.feedOrder = 'oldest'
    await start(server)
    openFeed('A Blog')
    await waitFor(() => expect(subjects()[0]).toBe('Post 1'))
    press('o')
    for (let n = 2; n <= 8; n++) {
      press('j')
      await waitFor(() => expect(document.querySelector('.position')).toHaveTextContent(`${n} of 8`))
    }
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Post 8' })).toBeInTheDocument())
    server.mail.push(numberedPost(9, hourOf2026(9)))
    emit({ type: 'mail', accountId: 'feeds' })
    await waitFor(() => expect(document.querySelector('.position')).toHaveTextContent('8 of 9'))
    press('j')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Post 9' })).toBeInTheDocument())
  })

  it('lists feeds oldest first as Settings or ⌘K have it', async () => {
    const server = longFeed()
    await start(server)
    openFeed('A Blog')
    await waitFor(() => expect(subjects()[0]).toBe('Post 68'))
    runCommand('oldest first')
    expect(server.requests('POST settings').at(-1)?.body).toEqual({ feedOrder: 'oldest' })
    await waitFor(() => expect(subjects()[0]).toBe('Post 1'))
    expect(server.requests('GET messages').at(-1)?.params?.get('order')).toBe('oldest')
    fireEvent.click(railItem(/^Mail/))
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(subjects()[0]).toBe('Quarterly numbers')
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'mail oldest')
    expect(paletteItems()).toContain('Show mail oldest first')
  })

  it('goes back to the feed and folder each section was left at', async () => {
    const server = withFeed()
    await start(server)
    fireEvent.click(sidebarRow('Sent'))
    await waitFor(() => expect(title()).toBe('Sent'))
    openFeed('A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    fireEvent.click(railItem(/^Mail/))
    await waitFor(() => expect(title()).toBe('Sent'))
    press('g')
    press('f')
    await waitFor(() => expect(title()).toBe('A Blog'))
    press('1', { metaKey: true, code: 'Digit1' })
    await waitFor(() => expect(title()).toBe('Sent'))
    cleanup()
    await start(server)
    await waitFor(() => expect(title()).toBe('Sent'))
  })

  it('subscribes to a feed from the sidebar, and shows it', async () => {
    const server = await start(feedsOn())
    expect(feedItems()).toEqual([])
    fireEvent.click(inFeeds().getByRole('button', { name: 'Subscribe to a feed…' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Feed or site address' }), 'https://news.example/{Enter}')
    await toasted('Subscribed to news.example')
    expect(server.requests('POST feeds')[0].body).toEqual({ url: 'https://news.example/' })
    await waitFor(() => expect(title()).toBe('news.example'))
    expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread', 'Starred', 'news.example'])
  })

  it('lists the feeds a pasted site offers', async () => {
    const server = feedsOn()
    server.offered['news.example'] = [
      { url: 'https://news.example/feed', title: 'News', following: false },
      { url: 'https://news.example/comments/feed', title: 'Comments on News', following: true },
      { url: 'https://news.example/podcast.xml', title: 'The News Podcast', following: false },
    ]
    await start(server)
    fireEvent.click(inFeeds().getByRole('button', { name: 'Subscribe to a feed…' }))
    await userEvent.paste('news.example')
    const offered = await screen.findAllByRole('option')
    expect(offered.map((o) => o.textContent)).toEqual([
      'Newsnews.example/feed',
      'Comments on NewsFollowing · news.example/comments/feed',
      'The News Podcastnews.example/podcast.xml',
    ])
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await toasted('Subscribed to news.example')
    expect(server.requests('POST feeds')[0].body).toEqual({ url: 'https://news.example/podcast.xml' })
  })

  it('follows a pasted site’s only feed without waiting for ↵', async () => {
    const server = await start(feedsOn())
    fireEvent.click(inFeeds().getByRole('button', { name: 'Subscribe to a feed…' }))
    await userEvent.paste('https://news.example/')
    await toasted('Subscribed to news.example')
    expect(server.requests('POST feeds').map((r) => r.body)).toEqual([{ url: 'https://news.example/' }])
  })

  it('subscribes from the button at the head’s end', async () => {
    await start(feedsOn())
    toFeeds()
    const button = document.querySelector('header button.compose') as HTMLElement
    expect(button).toHaveAccessibleName('Subscribe…')
    fireEvent.click(button)
    expect(screen.getByRole('textbox', { name: 'Feed or site address' })).toBeInTheDocument()
    press('Escape')
    press('c')
    expect(screen.getByRole('textbox', { name: 'Feed or site address' })).toBeInTheDocument()
    expect(document.querySelector('.composer')).toBeNull()
  })

  it('says why a feed could not be subscribed to', async () => {
    await start(feedsOn())
    runCommand('subscribe to a feed')
    const field = screen.getByRole('textbox', { name: 'Feed or site address' })
    await userEvent.type(field, 'nothing.example{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no feed at nothing.example.')
    expect(field).toHaveValue('nothing.example')
  })

  it('reads an item with a link to its page, without mail’s actions', async () => {
    await start(withFeed())
    await openBlog()
    expect(header().queryByRole('button', { name: 'Snooze…' })).toBeNull()
    expect(header().queryByRole('button', { name: 'Move to folder…' })).toBeNull()
    press('Enter')
    const link = await screen.findByRole('link', { name: /Read on blog\.example/ })
    expect(link).toHaveAttribute('href', 'https://blog.example/new')
    expect(link.querySelector('img')?.getAttribute('src')).toContain('/api/feeds/items/')
    for (const name of ['Done', 'Snooze…', 'Move to folder…', 'Mute', 'Mark as spam', 'Reply', 'Show person panel'])
      expect(header().queryByRole('button', { name })).toBeNull()
    expect(header().getByRole('button', { name: 'Mark unread' })).toBeInTheDocument()
    expect(screen.queryByText(/^Reply to/)).toBeNull()
    expect(screen.queryByText(/undisclosed recipients/)).toBeNull()
    expect(document.querySelector('aside.person')).toBeNull()
    press('r')
    await toasted('Feed items can’t be answered.')
    press('h')
    await toasted('Feed items can’t be snoozed.')
  })

  it('forwards an item as a message with its title and link', async () => {
    await start(withFeed())
    await openBlog()
    press('f')
    await waitFor(() => expect(field('Subject')).toHaveValue('New post'))
    expect(body().value).toContain('https://blog.example/new')
  })

  it('makes a task from an item with T, its link in the notes', async () => {
    const server = await start(withFeed())
    await openBlog()
    press('Enter')
    fireEvent.click(await waitFor(() => header().getByRole('button', { name: 'Task from this item…' })))
    const line = await screen.findByRole('textbox', { name: 'New task' })
    expect(line).toHaveValue('New post')
    fireEvent.keyDown(line, { key: 'Escape' })
    press('t')
    fireEvent.keyDown(await screen.findByRole('textbox', { name: 'New task' }), { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST tasks')).toHaveLength(1))
    expect(server.requests('POST tasks')[0].body).toMatchObject({ title: 'New post', notes: 'https://blog.example/new' })
    expect(server.requests('POST tasks')[0].body.mail).toBeUndefined()
  })

  it('says Chrome comes forward anyway beside Open pages behind Dispatch', async () => {
    const server = withFeed()
    Object.assign(server.desktop, { open: true, browser: 'Google Chrome' })
    await start(server)
    fireEvent.click(inFeeds().getByRole('button', { name: 'Feed settings' }))
    await screen.findByRole('switch', { name: 'Open pages behind Dispatch' })
    expect(screen.getByText(/doesn’t work with Chrome/)).toBeTruthy()
  })

  it('says nothing of Chrome with another browser', async () => {
    const server = withFeed()
    Object.assign(server.desktop, { open: true, browser: 'Safari' })
    await start(server)
    fireEvent.click(inFeeds().getByRole('button', { name: 'Feed settings' }))
    await screen.findByRole('switch', { name: 'Open pages behind Dispatch' })
    expect(screen.queryByText(/Chrome/)).toBeNull()
  })

  it('opens an item’s page once for ⇧O held down', async () => {
    const server = withFeed()
    server.desktop.open = true
    await start(server)
    await openBlog()
    press('O', { shiftKey: true })
    press('O', { shiftKey: true, repeat: true })
    press('O', { shiftKey: true, repeat: true })
    await new Promise((r) => setTimeout(r, 100))
    expect(server.requests('POST open')).toHaveLength(1)
  })

  it('opens an item’s page with ⇧O, behind Dispatch if Settings says so', async () => {
    const server = withFeed()
    server.desktop.open = true
    await start(server)
    await openBlog()
    press('O', { shiftKey: true })
    await waitFor(() => expect(server.requests('POST open').map((r) => r.body)).toEqual([{ url: 'https://blog.example/new', behind: false }]))
    expect(screen.queryByText(/behind Dispatch/)).toBeNull()

    fireEvent.click(inFeeds().getByRole('button', { name: 'Feed settings' }))
    fireEvent.click(await screen.findByRole('switch', { name: 'Open pages behind Dispatch' }))
    expect(server.requests('POST settings').at(-1)?.body).toEqual({ feedsBehind: true })
    press('Escape')

    press('j')
    press('O', { shiftKey: true })
    await toasted('Opened blog.example behind Dispatch')
    expect(server.requests('POST open').at(-1)?.body).toEqual({ url: 'https://blog.example/old', behind: true })
    press('k')
    press('Enter')
    fireEvent.click(await screen.findByRole('link', { name: /Read on blog\.example/ }))
    await waitFor(() => expect(server.requests('POST open')).toHaveLength(3))
    expect(server.requests('POST open').at(-1)?.body).toEqual({ url: 'https://blog.example/new', behind: true })
    fireEvent.click(document.querySelector('.reader h1 .title-link')!)
    await waitFor(() => expect(server.requests('POST open')).toHaveLength(4))
  })

  it('leads a post about a page elsewhere to that page', async () => {
    const server = feedsOn()
    server.desktop.open = true
    const fireball = { name: 'Daring Fireball', address: 'https://daringfireball.net/feeds/main' }
    server.feeds = [{ id: 'f2', url: fireball.address, title: 'Daring Fireball' }]
    const link = 'https://daringfireball.net/linked/2026/10/24/apple-music-ipod-404-page'
    const page = 'https://music.apple.com/404'
    server.mail.push(post('An iPod for Apple Music’s 404 Page', { folder: 'f2', feed: 'f2', from: fireball, link, external: page, date: day(15) }))
    server.bodies.set(server.mail.at(-1)!.messageId!, { html: '<p>Exquisitely well done.</p>', link, external: page })
    await start(server)
    openFeed('Daring Fireball')
    await waitFor(() => expect(subjects()).toEqual(['An iPod for Apple Music’s 404 Page']))
    press('O', { shiftKey: true })
    await waitFor(() => expect(server.requests('POST open').map((r) => r.body)).toEqual([{ url: page, behind: false }]))

    press('Enter')
    const card = await screen.findByRole('link', { name: /music\.apple\.com/ })
    expect(card).toHaveClass('linked-page')
    expect(card).toHaveAttribute('href', page)
    expect(card.querySelector('img')?.getAttribute('src')).toContain('/api/feeds/items/')
    fireEvent.error(card.querySelector('img')!)
    expect(card.querySelector('img')).toBeNull()
    expect(card.querySelector('.linked-page-icon')).not.toBeNull()
    expect(screen.queryByRole('link', { name: /Read on/ })).toBeNull()
    fireEvent.click(card)
    await waitFor(() => expect(server.requests('POST open')).toHaveLength(2))
    expect(server.requests('POST open').at(-1)?.body).toEqual({ url: page, behind: false })
    fireEvent.click(document.querySelector('.reader h1 .title-link')!)
    await waitFor(() => expect(server.requests('POST open')).toHaveLength(3))
    expect(server.requests('POST open').at(-1)?.body).toEqual({ url: link, behind: false })
  })

  it('opens an item’s page in a new tab outside the Mac app', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const server = withFeed()
    server.settings.feedsBehind = true
    await start(server)
    press('O', { shiftKey: true })
    await toasted('This message points to no page.')
    await openBlog()
    press('O', { shiftKey: true })
    expect(opened).toHaveBeenCalledWith('https://blog.example/new', '_blank', 'noopener,noreferrer')
    expect(server.requests('POST open')).toEqual([])
    opened.mockRestore()
  })

  it('opens the page a message points to with ⇧O', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const server = inbox()
    server.settings.feedsBehind = true
    server.mail.find((m) => m.subject === 'Quarterly numbers')!.action = { name: 'View report', url: 'https://example.com/report' }
    await start(server)
    press('O', { shiftKey: true })
    expect(opened).toHaveBeenCalledWith('https://example.com/report', '_blank', 'noopener,noreferrer')
    opened.mockRestore()
  })
  it('checks a cached mail action against current reputation', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const server = inbox()
    server.settings.linkSafety = true
    server.mail.find((m) => m.subject === 'Quarterly numbers')!.action = { name: 'View report', url: 'https://example.com/report' }
    server.on('POST link-safety/check', () => [{ href: 'https://example.com/report', url: 'https://example.com/report', source: 'PhishTank', checked: 0, expires: 0 }])
    await start(server)
    press('O', { shiftKey: true })
    expect(opened).not.toHaveBeenCalled()
    await toasted('This link is listed as phishing. Open the message to review its warning.')
  })

  it('never marks an item done', async () => {
    const server = await start(withFeed())
    await openBlog()
    expect(header().queryByRole('button', { name: 'Done' })).toBeNull()
    expect(rows()[0].querySelector('[title="Done  E"]')).toBeNull()
    press('e')
    await toasted('Marked read')
    expect(server.requests('POST flag')[0].body).toMatchObject({ items: [{ accountId: 'feeds', folder: 'f1' }], flag: 'seen', value: true })
    expect(server.requests('POST move')).toEqual([])
    expect(subjects()).toEqual(['New post', 'Old post'])
    press('z')
    await toasted('Undone')
    expect(server.requests('POST flag')[1].body).toMatchObject({ flag: 'seen', value: false })
  })

  it('shows a feed item’s images without asking', async () => {
    const server = withFeed()
    setNewPostBody(server, '<p>The post</p><img src="https://blog.example/picture.png">')
    await start(server)
    await openBlog()
    press('Enter')
    const frame = await waitFor(() => document.querySelector<HTMLIFrameElement>('.mail-frame iframe')!)
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(framed(frame)).toContain('img-src data: blob: http://* https://*;')
  })

  it('unsubscribes from the feed shown', async () => {
    const server = await start(withFeed())
    openFeed('A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    runCommand('unsubscribe from a blog')
    expect(server.requests('DELETE feeds/f1')).toHaveLength(0)
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Unsubscribe from A Blog?' })).getByRole('button', { name: /^Unsubscribe/ }))
    await toasted('Unsubscribed from A Blog')
    expect(server.requests('DELETE feeds/f1')).toHaveLength(1)
    await waitFor(() => expect(title()).toBe('All feeds'))
    expect(feedItems()).toEqual([])
  })

  it('unsubscribes from an item’s feed with ⌘U, after asking', async () => {
    const server = await start(withFeed())
    await openBlog()
    press('u', { metaKey: true })
    const asked = screen.getByRole('alertdialog', { name: 'Unsubscribe from A Blog?' })
    expect(asked).toHaveTextContent('Its items go with it.')
    expect(server.requests('DELETE feeds/f1')).toHaveLength(0)
    fireEvent.click(within(asked).getByRole('button', { name: /^Unsubscribe/ }))
    await toasted('Unsubscribed from A Blog')
    expect(server.requests('DELETE feeds/f1')).toHaveLength(1)
  })

  it('shows a feed’s site’s icon', async () => {
    const server = withFeed()
    server.feeds.push(plainFeed)
    server.feeds[0].icon = '2026-10-21T10:00:00.000Z'
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'A Blog1', 'Plain']))
    const [, , , , blogRow, plainRow] = feedRows()
    expect(blogRow.querySelector('img')?.getAttribute('src')).toMatch(/^\/api\/feeds\/f1\/icon\?v=2026-10-21T10%3A00%3A00.000Z/)
    expect(plainRow.querySelector('img')).toBeNull()
  })

  it('shows a feed’s site’s icon in comfortable lists', async () => {
    const server = withFeed()
    server.feeds.push(plainFeed)
    server.feeds[0].icon = '2026-10-21T10:00:00.000Z'
    server.mail.push(plainPost(day(12)))
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread2', 'Starred', 'A Blog1', 'Plain1']))
    openFeed('All feeds')
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Plain post', 'Old post']))
    const faces = rows().map((row) => row.querySelector('.avatar'))
    expect(faces[0]!.querySelector('img')?.getAttribute('src')).toMatch(/^\/api\/feeds\/f1\/icon\?v=2026-10-21T10%3A00%3A00.000Z/)
    expect(faces[1]!.querySelector('img[src*="/api/feeds/"]')).toBeNull()
    expect(faces[1]!.textContent).toBe('P')
  })

  it('shows an item’s feed from its name or icon in the reader', async () => {
    const server = withFeed()
    server.feeds.push(plainFeed)
    server.mail.push(plainPost(day(12)))
    await start(server)
    openFeed('All feeds')
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Plain post', 'Old post']))
    press('Enter')
    const name = await within(reading()!).findByRole('button', { name: 'A Blog' })
    expect(name).toHaveAttribute('title', 'Show A Blog')
    expect(reading()!.querySelector('.avatar-button')).toHaveAttribute('title', 'Show A Blog')
    fireEvent.click(name)
    await waitFor(() => expect(title()).toBe('A Blog'))
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Old post']))
    expect(reading()).toBeNull()
  })

  it('makes a folder of feeds and moves a feed into it', async () => {
    const server = withFeed()
    server.feeds.push(plainFeed)
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'A Blog1', 'Plain']))

    fireEvent.contextMenu(document.querySelector('.feed-tree')!)
    expect(menuItems()).toEqual(['Mark all read', 'Fetch now', 'New folder…', 'Subscribe to a feed…', 'Feed settings'])
    fireEvent.click(menuItem('New folder…'))
    answerPalette('Name of the new folder of feeds…', 'Reading')
    await toasted('Made the folder Reading')
    expect(server.requests('POST feeds/folders')[0].body).toEqual({ name: 'Reading' })
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading', 'A Blog1', 'Plain']))

    fireEvent.contextMenu(feedRow('A Blog'))
    expect(menuItems()).toEqual(['Mark all read', 'Fetch now', 'Rename…', 'Move to folder…', 'Show only what the feed sends', 'Change address…', 'Copy the feed’s address', 'Unsubscribe…'])
    fireEvent.click(menuItem('Move to folder…'))
    expect(paletteItems()).toEqual(['Reading'])
    fireEvent.click(palette().getByText('Reading'))
    await waitFor(() => expect(server.requests('PATCH feeds/f1')[0]?.body).toEqual({ folder: 'Reading' }))
    await toasted('Moved A Blog to Reading')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading1', 'A Blog1', 'Plain']))

    fireEvent.click(inFeeds().getByRole('button', { name: 'Fold Reading' }))
    expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading1', 'Plain'])
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { collapsed: ['feeds:folder:Reading'] } })
    openFeed('Reading')
    await waitFor(() => expect(title()).toBe('Reading'))
    expect(subjects()).toEqual(['New post', 'Old post'])
    fireEvent.click(inFeeds().getByRole('button', { name: 'Unfold Reading' }))
    expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading1', 'A Blog1', 'Plain'])
  })

  it('renames and deletes a folder of feeds', async () => {
    const server = withFeed()
    server.feeds[0].folder = 'Reading'
    await start(server)
    openFeed('Reading')
    await waitFor(() => expect(title()).toBe('Reading'))

    fireEvent.contextMenu(feedRow('Reading'))
    expect(menuItems()).toEqual(['Mark all read', 'Fetch now', 'Rename…', 'Delete…'])
    fireEvent.click(menuItem('Fetch now'))
    await waitFor(() => expect(server.requests('POST refresh')[0]?.body).toEqual({ accountId: 'feeds', folder: 'folder:Reading' }))
    chooseInMenuOf('Reading', 'Rename…')
    expect(screen.getByPlaceholderText('New name for Reading…')).toHaveValue('Reading')
    answerPalette('New name for Reading…', 'Later')
    await toasted('Renamed Reading to Later')
    expect(server.requests('POST feeds/folders/rename')[0].body).toEqual({ from: 'Reading', name: 'Later' })
    await waitFor(() => expect(title()).toBe('Later'))

    chooseInMenuOf('Later', 'Delete…')
    const asked = screen.getByRole('alertdialog', { name: 'Delete Later?' })
    expect(server.requests('POST feeds/folders/delete')).toHaveLength(0)
    fireEvent.click(within(asked).getByRole('button', { name: /^Delete Later/ }))
    await toasted('Deleted Later; its feeds are in no folder now')
    expect(server.requests('POST feeds/folders/delete')[0].body).toEqual({ name: 'Later' })
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'A Blog1']))
  })

  it('takes back with Z what was changed about feeds and their folders', async () => {
    const server = withFeed()
    server.feeds[0].folder = 'Reading'
    await start(server)
    openFeed('Reading')
    await waitFor(() => expect(title()).toBe('Reading'))
    const undone = async () => {
      press('z')
      await toasted('Undone')
    }
    const before = feedItems()

    chooseInMenuOf('Reading', 'Rename…')
    answerPalette('New name for Reading…', 'Later')
    await toasted('Renamed Reading to Later')
    await waitFor(() => expect(title()).toBe('Later'))
    await undone()
    await waitFor(() => expect(title()).toBe('Reading'))

    chooseInMenuOf('Reading', 'Delete…')
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Delete Reading/ }))
    await toasted('Deleted Reading; its feeds are in no folder now')
    await undone()
    expect(feedItems()).toEqual(before)

    chooseInMenuOf('A Blog', 'Rename…')
    answerPalette('New name for A Blog…', 'The Blog')
    await toasted('Renamed A Blog to The Blog')
    await undone()
    expect(feedItems()).toEqual(before)

    chooseInMenuOf('A Blog', 'Move to folder…')
    fireEvent.click(palette().getByText('Out of', { exact: false }))
    await toasted('Took A Blog out of Reading')
    await undone()
    expect(feedItems()).toEqual(before)
  })

  it('says a new address can’t be undone', async () => {
    const server = withFeed()
    await start(server)
    await waitFor(() => expect(feedItems()).toContain('A Blog1'))
    chooseInMenuOf('A Blog', 'Change address…')
    answerPalette('New address for A Blog…', 'https://blog.example/best.xml')
    await toasted('Changed the address of A Blog')
    press('z')
    await toasted('That can’t be undone.')
    expect(server.requests('PATCH feeds/f1')).toHaveLength(1)
  })

  it('says unsubscribing can’t be undone, rather than undoing what came before', async () => {
    const server = withFeed()
    await start(server)
    await waitFor(() => expect(feedItems()).toContain('A Blog1'))
    chooseInMenuOf('A Blog', 'Rename…')
    answerPalette('New name for A Blog…', 'The Blog')
    await toasted('Renamed A Blog to The Blog')
    await waitFor(() => expect(feedItems()).toContain('The Blog1'))
    chooseInMenuOf('The Blog', 'Unsubscribe…')
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Unsubscribe/ }))
    await toasted('Unsubscribed from The Blog')
    press('z')
    await toasted('That can’t be undone.')
    expect(server.requests('PATCH feeds/f1')).toHaveLength(1)
  })

  it('names a renamed feed in its open list', async () => {
    const server = await start(withFeed())
    await openBlog()
    for (const item of server.mail) if (item.feed === 'f1') item.from = { ...blog, name: 'Letters' }
    chooseInMenuOf('A Blog', 'Rename…')
    answerPalette('New name for A Blog…', 'Letters')
    await toasted('Renamed A Blog to Letters')
    await waitFor(() => expect(rows()[0]).toHaveTextContent('Letters'))
  })

  it('shows a feed’s whole articles or only what it sends', async () => {
    const server = withFeed()
    await start(server)
    await waitFor(() => expect(feedItems()).toContain('A Blog1'))
    fireEvent.contextMenu(feedRow('A Blog'))
    expect(screen.queryByRole('menuitem', { name: 'Show whole articles' })).toBeNull()
    fireEvent.click(menuItem('Show only what the feed sends'))
    await toasted('Showing only what A Blog sends')
    expect(server.requests('PATCH feeds/f1')[0].body).toEqual({ articles: false })

    fireEvent.contextMenu(feedRow('A Blog'))
    expect(await screen.findByRole('menuitem', { name: 'Show whole articles' })).toBeTruthy()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    openFeed('A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    runCommand('show whole articles in a blog')
    await toasted('Showing whole articles in A Blog')
    expect(server.requests('PATCH feeds/f1')[1].body).toEqual({ articles: true })
  })

  it('shows an item read before as the feed’s setting has it now', async () => {
    const server = withFeed()
    setNewPostBody(server, '<p>The whole article</p>')
    await start(server)
    await waitFor(() => expect(feedItems()).toContain('A Blog1'))
    await openBlog()
    press('Enter')
    await waitFor(() => expect(articleShown()).toContain('The whole article'))
    press('Escape')

    setNewPostBody(server, '<p>What the feed sends</p>')
    chooseInMenuOf('A Blog', 'Show only what the feed sends')
    await toasted('Showing only what A Blog sends')
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Old post']))
    press('Enter')
    await waitFor(() => expect(articleShown()).toContain('What the feed sends'))
  }, 15_000)

  it('shows a spinner while an item’s article is fetched', async () => {
    const server = withFeed()
    let arrive = () => {}
    const arrived = new Promise<void>((resolve) => (arrive = resolve))
    server.on('GET message', async ({ params }: Call) => {
      if (!params.get('whole')) return message({ html: null, text: '', fetching: true })
      await arrived
      return message({ html: '<p>The article</p>', text: 'The article' })
    })
    await start(server)
    await openBlog()
    press('Enter')
    await waitFor(() => expect(reading()?.querySelector('.plain')).toBeInTheDocument())
    expect(reading()?.querySelector('.spinner')).toBeInTheDocument()
    arrive()
    await waitFor(() => expect(articleShown()).toContain('The article'))
    expect(reading()?.querySelector('.spinner')).toBeNull()
  })

  it('says that an item’s article could not be loaded, and loads it on Try again', async () => {
    const server = withFeed()
    let reachable = false
    server.on('GET message', ({ params }: Call) => {
      if (reachable) return message({ html: '<p>The article</p>', text: 'The article' })
      return message({ html: null, text: '', link: 'https://blog.example/new', ...(params.get('whole') ? { articleFailed: true } : { fetching: true }) })
    })
    await start(server)
    await openBlog()
    press('Enter')
    expect(await screen.findByText('Couldn’t load the article.')).toBeInTheDocument()
    expect(reading()?.querySelector('.spinner')).toBeNull()
    expect(screen.getByRole('link', { name: /Read on blog\.example/ })).toBeInTheDocument()
    reachable = true
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(articleShown()).toContain('The article'))
    expect(screen.queryByText('Couldn’t load the article.')).toBeNull()
  })

  it('shows only what the feed sent when that has text and the article could not be loaded', async () => {
    const server = withFeed()
    server.on('GET message', () => message({ html: '<p>What the feed sent</p>', articleFailed: true }))
    await start(server)
    await openBlog()
    press('Enter')
    await waitFor(() => expect(articleShown()).toContain('What the feed sent'))
    expect(screen.queryByText('Couldn’t load the article.')).toBeNull()
  })

  it('takes an error away once the item loads', async () => {
    const server = withFeed()
    server.on('GET message', () => {
      throw new Refusal('The server is busy.')
    })
    await start(server)
    await openBlog()
    press('Enter')
    expect(await screen.findByText('The server is busy.')).toBeInTheDocument()
    server.on('GET message', () => message({ html: '<p>The article</p>' }))
    server.on('POST refresh', () => {
      server.mail = server.mail.map((m) => (m.subject === 'New post' ? { ...m, version: 1 } : m))
      return { new: 0 }
    })
    runCommand('refresh')
    await waitFor(() => expect(articleShown()).toContain('The article'))
    expect(screen.queryByText('The server is busy.')).toBeNull()
  })

  it('shows the correction of an item open while its feed puts it right', async () => {
    const server = withFeed()
    setNewPostBody(server, '<p>As first posted</p>')
    await start(server)
    await openBlog()
    press('Enter')
    await waitFor(() => expect(articleShown()).toContain('As first posted'))

    server.on('POST refresh', () => {
      server.mail = server.mail.map((m) => (m.subject === 'New post' ? { ...m, version: 1 } : m))
      setNewPostBody(server, '<p>As corrected</p>')
      return { new: 0 }
    })
    runCommand('refresh')
    await waitFor(() => expect(articleShown()).toContain('As corrected'))
  })

  it('marks all a feed, a folder or the feeds’ views show read', async () => {
    const server = withFeed()
    server.feeds.push({ ...plainFeed, folder: 'Reading' })
    server.mail.push(plainPost(day(14)))
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread2', 'Starred', 'Reading1', 'Plain1', 'A Blog1']))

    chooseInMenuOf('Reading', 'Mark all read')
    await toasted('Marked 1 item in Reading read')
    expect(server.requests('POST read-all')[0].body).toEqual({ accountId: 'feeds', folder: 'folder:Reading' })
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading', 'Plain', 'A Blog1']))
    press('z')
    await toasted('Undone')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread2', 'Starred', 'Reading1', 'Plain1', 'A Blog1']))

    fireEvent.contextMenu(feedRow('Unread'))
    expect(menuItems()).toEqual(['Mark all read', 'Fetch now'])
    fireEvent.click(menuItem('Mark all read'))
    await toasted('Marked 2 items in Unread read')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread', 'Starred', 'Reading', 'Plain', 'A Blog']))
    chooseInMenuOf('Starred', 'Mark all read')
    await toasted('Nothing unread in Starred')

    press('z')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread2', 'Starred', 'Reading1', 'Plain1', 'A Blog1']))
    openFeed('A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    runCommand('mark all read in a blog')
    await toasted('Marked 1 item in A Blog read')
    expect(server.requests('POST read-all').at(-1)!.body).toEqual({ accountId: 'feeds', folder: 'f1' })
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading1', 'Plain1', 'A Blog']))
  })

  it('lists in Today what came today', async () => {
    const server = withFeed()
    server.mail.push(post('Today’s post', { date: new Date().toISOString() }))
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today1', 'Unread2', 'Starred', 'A Blog2']))
    openFeed('Today')
    await waitFor(() => expect(title()).toBe('Today'))
    expect(subjects()).toEqual(['Today’s post'])
  })

  it('renames, re-addresses and unsubscribes from a feed', async () => {
    const server = withFeed()
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'A Blog1']))
    chooseInMenuOf('A Blog', 'Rename…')
    answerPalette('New name for A Blog…', 'The Blog')
    await toasted('Renamed A Blog to The Blog')
    expect(server.requests('PATCH feeds/f1')[0].body).toEqual({ title: 'The Blog' })
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'The Blog1']))

    chooseInMenuOf('The Blog', 'Change address…')
    expect(screen.getByPlaceholderText<HTMLInputElement>('New address for The Blog…').value).toBe(blog.address)
    answerPalette('New address for The Blog…', 'https://blog.example/best.xml')
    await toasted('Changed the address of The Blog')
    expect(server.requests('PATCH feeds/f1')[1].body).toEqual({ url: 'https://blog.example/best.xml' })

    chooseInMenuOf('The Blog', 'Unsubscribe…')
    expect(server.requests('DELETE feeds/f1')).toHaveLength(0)
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Unsubscribe/ }))
    await toasted('Unsubscribed from The Blog')
    expect(server.requests('DELETE feeds/f1')).toHaveLength(1)
  })

  it('moves a feed into a folder by dragging', async () => {
    const server = withFeed()
    server.feeds.push({ ...plainFeed, folder: 'Reading' })
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading', 'Plain', 'A Blog1']))
    const folder = feedRow('Reading').closest('.nav-folder')!

    fireEvent.dragStart(feedRow('A Blog'))
    fireEvent.dragOver(feedRow('Plain'))
    expect(folder).toHaveClass('drop-into')
    fireEvent.drop(feedRow('Plain'))
    await waitFor(() => expect(server.requests('PATCH feeds/f1')[0]?.body).toEqual({ folder: 'Reading' }))
    await toasted('Moved A Blog to Reading')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading1', 'A Blog1', 'Plain']))

    fireEvent.dragStart(feedRow('A Blog'))
    fireEvent.dragOver(feedRow('Reading'))
    expect(feedRow('Reading').closest('.nav-folder')).not.toHaveClass('drop-into')
    fireEvent.drop(document.querySelector('.feed-tree')!)
    await waitFor(() => expect(server.requests('PATCH feeds/f1')[1]?.body).toEqual({ folder: '' }))
    await toasted('Took A Blog out of Reading')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading', 'Plain', 'A Blog1']))
  })

  it('orders folders and feeds by dragging', async () => {
    const server = withFeed()
    server.feedFolders = ['News', 'Reading']
    server.feeds.push(plainFeed, { id: 'f3', url: 'https://third.example/rss', title: 'Third', folder: 'Reading' })
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'News', 'Reading', 'Third', 'A Blog1', 'Plain']))

    fireEvent.dragStart(feedRow('Reading'))
    dragTo('dragover', feedRow('News'), 0)
    expect(feedRow('News')).toHaveClass('drop-before')
    dragTo('drop', feedRow('News'), 0)
    expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading', 'Third', 'News', 'A Blog1', 'Plain'])

    fireEvent.dragStart(feedRow('Plain'))
    dragTo('dragover', feedRow('A Blog'), 0)
    expect(feedRow('Reading').closest('.nav-folder')).not.toHaveClass('drop-into')
    dragTo('drop', feedRow('A Blog'), 0)
    expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread1', 'Starred', 'Reading', 'Third', 'News', 'Plain', 'A Blog1'])
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { order: { feeds: ['folder:Reading', 'folder:News', 'f3', 'f2', 'f1'] } } })
    expect(server.requests('PATCH feeds/f2')).toHaveLength(0)
  })

  it('has a section of its own in Settings', async () => {
    const server = withFeed()
    server.desktop.open = true
    await start(server)
    await openBlog()
    fireEvent.click(inFeeds().getByRole('button', { name: 'Feed settings' }))
    expect(await sheet().findByRole('heading', { name: 'Feeds' })).toBeInTheDocument()
    expect(sheet().queryByRole('textbox')).toBeNull()

    expect(within(sheet().getByRole('radiogroup', { name: 'Clicking an item' })).getByRole('radio', { name: 'Reads it here' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(sheet().getByRole('radio', { name: 'Opens its page' }))
    expect(server.requests('POST settings').at(-1)?.body).toEqual({ feedClick: 'page' })
    press('Escape')
    fireEvent.click(rows()[0])
    await waitFor(() => expect(server.requests('POST open').map((r) => r.body)).toEqual([{ url: 'https://blog.example/new', behind: false }]))
    expect(reading()).toBeNull()
    await waitFor(() => expect(server.requests('POST flag')[0]?.body).toMatchObject({ flag: 'seen', value: true }))
  })

  it('follows the feeds of an OPML file, and says which could not be fetched', async () => {
    const server = await start(feedsOn())
    server.imported = { added: 2, known: 1, failed: [{ url: 'https://gone.example/rss', title: 'Gone', error: 'gone.example answered 404 Not Found.' }] }
    runCommand('feed settings')
    expect(await sheet().findByRole('button', { name: /Import OPML/ })).toBeInTheDocument()
    const opml = new File(['Reader'], 'subscriptions.opml', { type: 'text/x-opml' })
    await userEvent.upload(sheet().getByLabelText('OPML file'), opml)
    expect(await sheet().findByRole('status')).toHaveTextContent('Subscribed to 2 feeds. 1 you follow already. 1 could not be fetched:Gone (gone.example answered 404 Not Found.)')
    expect(server.requests('POST feeds/opml')[0].body).toEqual({ text: 'Reader' })
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Today', 'Unread', 'Starred', 'Reader 1', 'Reader 2']))
    expect(sheet().getByRole('link', { name: 'Export OPML' })).toHaveAttribute('href', '/api/feeds/opml')
  })

  it('fetches the feeds again on Refresh', async () => {
    const server = await start(withFeed())
    openFeed('A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    runCommand('refresh')
    await waitFor(() => expect(server.requests('POST refresh')[0]?.body).toEqual({ accountId: 'feeds', folder: 'f1' }))
  })

  it('fetches a folder’s feeds as it opens and one feed on Fetch now, not on reload', async () => {
    const server = await start(withFeed())
    openFeed('All feeds')
    await waitFor(() => expect(server.requests('POST feeds/open').map((r) => r.body)).toEqual([{ path: 'INBOX' }]))
    chooseInMenuOf('A Blog', 'Fetch now')
    await waitFor(() => expect(server.requests('POST refresh').map((r) => r.body)).toEqual([{ accountId: 'feeds', folder: 'f1' }]))
    emit({ type: 'mail', accountId: 'feeds' })
    await waitFor(() => expect(server.requests('GET messages').length).toBeGreaterThan(1))
    expect(server.requests('POST feeds/open')).toHaveLength(1)
  })
})
