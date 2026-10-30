import { getAccount, listAccounts, saveAccount, saveAnswer } from '../accounts/accounts.js'
import * as calendars from '../calendar/calendars.js'
import * as identities from '../accounts/identities.js'
import { draftOf } from '../calendar/events.js'
import { mapsLink } from '../calendar/maps.js'
import { places } from '../calendar/places.js'
import { ANSWER_WORDS, inviteText, replyTo } from '../calendar/invite.js'
import * as log from '../log.js'
import * as mail from '../mail/mail.js'
import * as smtp from '../mail/send.js'
import { inviteOf, meetingAsk, meetingIn } from '../mail/sources.js'
import * as tasks from '../tasks/tasks.js'
import { t } from '../words.js'
import { misfit, shown } from './shared.js'

/**
 * Calendars and events: showing, making and changing them, answering invitations.
 * @param {import('../api/calendar.js').App} app
 * @param {import('./shared.js').Context} context
 */
export function calendarRoutes(app, { broadcast, calendarOn, openExternal, showCalendars }) {
  // Answers an invitation in a message, accepted, tentative or declined, by mail to its organizer, which their calendar
  // reads; or Outlook's mail inviting to a meeting, which carries no invitation, in the calendar Exchange put it in.
  app.post('/api/rsvp', async (req, res) => {
    const { accountId, folder, uid, answer, tell = true } = req.body
    const account = getAccount(accountId)
    const parsed = await mail.message(account, folder, uid)
    const ics = inviteText(parsed.attachments)
    const ask = !ics && meetingAsk(parsed, null)
    const invite = ics ? inviteOf(account, parsed) : ask && (await meetingIn(account, ask))
    if (!invite?.organizer?.address || invite.cancelled) return res.status(400).json({ error: t('There is no invitation to answer here.') })
    if (invite.answer === answer) return res.json({ answer })
    // In the account's calendar, it is answered there, which marks it in the calendar too and tells the organizer.
    const inCalendar = calendarOn() && calendars.inCalendar(account.id, invite.uid)
    if (inCalendar) {
      await calendars.respond(inCalendar, answer, { tell })
      saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: answer })
      log.info('rsvp: answered in the calendar', { account: account.id, answer })
      return res.json({ answer, calendar: true })
    }
    if (!ics) return res.status(400).json({ error: t('There is no invitation to answer here.') })
    const unsaved = tell ? await mailAnswer(account, parsed, ics, invite, answer) : null
    saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: calendars.answerOf(account.id, invite.uid) })
    // Another window showing the invitation shows the answer.
    broadcast({ type: 'calendar' })
    log.info('rsvp: answered', { account: account.id, answer })
    res.json(unsaved ? { answer, warning: t('Answered, but the answer could not be saved to Sent ({error}).', { error: unsaved.message }) } : { answer })
  })

  /**
   * Mails the organizer the answer to an invitation in a message, from the address invited, an alias or one the account
   * sends as, as the organizer asked it. Resolves to the error saving it to Sent, if that failed.
   */
  async function mailAnswer(account, parsed, ics, invite, answer) {
    const own = await identities.identities(account).catch(() => [{ name: account.name, email: account.email.toLowerCase() }])
    const invited = own.find((i) => invite.attendees.some((a) => a.address === i.email.toLowerCase()))
    const me = invited ? { name: invited.name || account.name, address: invited.email } : { name: account.name, address: account.email }
    const words = ANSWER_WORDS[answer]
    return smtp.send(account, {
      from: me.address,
      to: invite.organizer.name ? `"${invite.organizer.name.replace(/"/g, "'")}" <${invite.organizer.address}>` : invite.organizer.address,
      subject: `${words}: ${invite.summary || parsed.subject || 'Invitation'}`,
      text: `${me.name || me.address} has ${words.toLowerCase()} this invitation.`,
      inReplyTo: parsed.messageId,
      references: [parsed.references, parsed.messageId].flat().filter(Boolean),
      icalEvent: { method: 'REPLY', content: replyTo(ics, me, answer) },
    })
  }

  // Shows an account's calendars, as showCalendars does, and no longer.
  app.post('/api/accounts/:id/calendar', async (req, res) =>
    res.json(shown(await showCalendars(getAccount(req.params.id), String(req.body.url ?? '').trim() || undefined))),
  )

  app.delete('/api/accounts/:id/calendar', (req, res) => {
    const { calendar: _, ...account } = getAccount(req.params.id)
    calendars.forget(account.id)
    tasks.forget(account.id)
    const saved = saveAccount({ ...account, calendar: null })
    broadcast({ type: 'calendar' })
    broadcast({ type: 'tasks' })
    res.json(shown(saved))
  })

  // The calendars shown (see calendars.js), following one by its address, and naming, coloring and hiding them.
  app.get('/api/calendars', (req, res) => res.json(calendars.list()))

  app.post('/api/calendars', async (req, res) => {
    const calendar = await calendars.subscribe(req.body.url, { name: req.body.name })
    broadcast({ type: 'calendar' })
    res.json(calendar)
  })

  app.patch('/api/calendars/:id', (req, res) => {
    const calendar = calendars.update(req.params.id, req.body)
    broadcast({ type: 'calendar' })
    res.json(calendar)
  })

  app.delete('/api/calendars/:id', (req, res) => {
    calendars.unsubscribe(req.params.id)
    broadcast({ type: 'calendar' })
    res.json({})
  })

  app.post('/api/calendars/refresh', async (req, res) => {
    if (req.body.id != null && typeof req.body.id !== 'string') throw misfit()
    const changed = req.body.id ? await calendars.fetchNow(req.body.id) : await calendars.refreshNow()
    if (changed) broadcast({ type: 'calendar' })
    res.json({ changed })
  })

  // What happens from `from` to `to` (ISO instants) in the calendars shown, one occurrence in full, and what clashes with a time.
  app.get('/api/occurrences', (req, res) => {
    const [from, to] = [Date.parse(req.query.from), Date.parse(req.query.to)]
    if (!(from < to)) return res.status(400).json({ error: t('That is not a span of time.') })
    res.json(calendars.between(from, to))
  })

  // The events a search finds, as the search field shows them above the mail it finds.
  app.get('/api/occurrences/search', (req, res) => res.json(calendarOn() ? calendars.search(String(req.query.q ?? '')) : []))

  // Shows a place, an event's or a hotel's a message books, in Maps, or on Google Maps off the Mac.
  app.post('/api/maps', (req, res) => {
    const place = typeof req.body.place === 'string' ? req.body.place.trim() : ''
    if (!place) return res.status(400).json({ error: t('There is no place to show.') })
    openExternal(mapsLink(place))
    res.json({})
  })

  // The places a name being typed in the editor may be, from Photon; none where it can't be reached.
  app.get('/api/places', async (req, res) => res.json(await places(String(req.query.q ?? '')).catch(() => [])))

  app.get('/api/event', (req, res) => {
    const event = calendars.event(req.query.id)
    if (!event) return res.status(404).json({ error: t('That event is no longer in the calendar.') })
    res.json(event)
  })

  // The meeting a mail is about (see meetingIn): { invite, calendars }, `calendars` whether the account's calendars are
  // shown, so that one called off and not in them can say so.
  app.get('/api/meeting', async (req, res) => {
    const { account, uid, start, subject, topic, organizer, name, messageId } = req.query
    const known = listAccounts().find((a) => a.id === account)
    if (!known) return res.json({ invite: null, calendars: false })
    const invite = await meetingIn(known, { uid, start, subject, topic, organizer, name, messageId })
    res.json({ invite, calendars: calendars.list().some((c) => c.source === known.id) })
  })

  app.get('/api/clashes', (req, res) => res.json(calendars.clashes(String(req.query.start), String(req.query.end), { uid: req.query.uid })))

  // Events made, changed, deleted and answered in the calendars Dispatch can write to; see calendars.js. A draft is as
  // events.js has it; `which` says whether a change to a repeating event is to this occurrence ('one'), this one and those
  // after it ('following'), or all of them.
  app.get('/api/calendars/writable', (req, res) => res.json(calendars.writable()))
  const WHICH = ['one', 'following', 'all']

  // Each changes the copy and answers; the calendar's server has it behind, which tells the windows and mails the guests.
  app.post('/api/event', async (req, res) => {
    const { calendar, ...fields } = req.body
    const { id } = await calendars.create(calendar, draftOf(fields))
    res.json({ id })
  })

  app.patch('/api/event', async (req, res) => {
    const { id, which, ...fields } = req.body
    await calendars.change(id, draftOf(fields), { which: WHICH.includes(which) ? which : 'all' })
    res.json({})
  })

  app.delete('/api/event', async (req, res) => {
    const { id, which } = req.body
    await calendars.remove(String(id), { which: WHICH.includes(which) ? which : 'all' })
    res.json({})
  })

  app.post('/api/event/answer', async (req, res) => {
    const { id, answer, tell } = req.body
    await calendars.respond(id, answer, { tell: tell !== false })
    res.json({ answer })
  })
}
