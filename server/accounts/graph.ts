import { t } from '../words.ts'

// Microsoft accounts send through Microsoft Graph, which unlike SMTP works without SMTP AUTH turned on for the mailbox.
export const GRAPH_SEND_SCOPE = 'https://graph.microsoft.com/Mail.Send'
// The auto-reply and the inbox rules; rules name folders by Graph's IDs, which only reading the folders gives.
// Signing in asks for these with mail.
export const MAILBOX_SCOPES = 'https://graph.microsoft.com/MailboxSettings.ReadWrite https://graph.microsoft.com/Mail.ReadBasic'
// Telling Microsoft that mail is junk or not, as Outlook's Report does, so its filter learns (see junkreport.js). Mail
// itself stays on IMAP; this is for what only Graph does to a message.
export const MAIL_WRITE_SCOPE = 'https://graph.microsoft.com/Mail.ReadWrite'
// Shared mailboxes (see GROUPS.md), opened and sent from through the account of someone with Full Access to them: their
// folders read through Graph, and mail sent from them. People may allow both themselves; adding a shared mailbox asks.
export const SHARED_READ_SCOPE = 'https://graph.microsoft.com/Mail.Read.Shared'
export const SHARED_SEND_SCOPE = 'https://graph.microsoft.com/Mail.Send.Shared'
// The people and groups the user writes to most, from which the organisation's groups and distribution lists are
// suggested as recipients (see groups.js); people may allow it themselves.
export const PEOPLE_SCOPE = 'https://graph.microsoft.com/People.Read'
// Who is in the organisation's groups: finding a group by its address and listing its members, which only an admin may
// allow, with their addresses, which reading users' basic profiles gives.
export const GROUP_MEMBERS_SCOPES = ['https://graph.microsoft.com/GroupMember.Read.All', 'https://graph.microsoft.com/User.ReadBasic.All']
// Colleagues' pictures, and their titles and departments, which only an organisation's admin may allow (see pictures.js).
export const PHOTO_SCOPE = 'https://graph.microsoft.com/ProfilePhoto.Read.All'
export const PROFILE_SCOPE = 'https://graph.microsoft.com/User.Read.All'
// The account's own Outlook contacts, read only, for People and who they are (see pictures.js). People may allow it
// themselves where their organisation lets them; signing in doesn't ask for it, so mail's approval never waits on it.
export const CONTACTS_SCOPE = 'https://graph.microsoft.com/Contacts.Read'
// Adding someone to them, when the user asks (see save-contact.js); asked for apart, when it is first used.
export const CONTACTS_WRITE_SCOPE = 'https://graph.microsoft.com/Contacts.ReadWrite'
// The calendars (see mscal.js), to read now and to answer invitations in later. Signing in does not ask for it, so the
// approval organisations are asked for mail stays as it was; showing an account's calendars asks for it.
export const CALENDAR_SCOPE = 'https://graph.microsoft.com/Calendars.ReadWrite'
// A shared mailbox's calendar, which its members may allow themselves, as they do its mail.
export const SHARED_CALENDAR_SCOPE = 'https://graph.microsoft.com/Calendars.ReadWrite.Shared'
// Microsoft To Do (see mstodo.js), asked for apart, as calendars are, when an account's tasks are first shown.
export const TASKS_SCOPE = 'https://graph.microsoft.com/Tasks.ReadWrite'
// The names of OneDrive and SharePoint files the user links to, which a link pasted into the composer shows in its place
// (see doclinks.js); signing in asks for it.
export const FILES_SCOPE = 'https://graph.microsoft.com/Files.Read.All'
// Files too large to send, put in the user's own OneDrive and linked to instead (see cloudfiles.js); signing in asks for it.
export const UPLOAD_SCOPE = 'https://graph.microsoft.com/Files.ReadWrite'

/**
 * Sends `raw` MIME from the signed-in mailbox, or with `shared` from that shared mailbox; Graph takes the recipients, Bcc
 * included, from its headers and files a copy in the Sent Items of the mailbox it went from. A From of another mailbox
 * sent from the signed-in one goes out as that mailbox where Exchange gives the user Send As or Send on Behalf rights to
 * it; the copy then goes to the user's own Sent Items.
 */
export async function sendMime(token: string, raw: Buffer, shared?: string) {
  const from = shared ? `users/${encodeURIComponent(shared).replace('%40', '@')}` : 'me'
  const response = await fetch(`https://graph.microsoft.com/v1.0/${from}/sendMail`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
    body: raw.toString('base64'),
  })
  if (response.ok) return
  const { error } = await response.json().catch(() => ({}))
  if (error?.code === 'ErrorSendAsDenied')
    throw Object.assign(
      new Error(
        shared
          ? t('Your organisation hasn’t let you send from {address}. An Exchange admin can give you Send As or Send on Behalf rights to it.', { address: shared })
          : t('Microsoft won’t send from that address: your mailbox has no Send As rights to it. An Exchange admin can grant them.'),
      ),
      { code: 'ErrorSendAsDenied' },
    )
  throw new Error(error?.message ?? t('{name} refused the message ({status}).', { name: 'Microsoft', status: response.status }))
}
