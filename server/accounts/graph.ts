import { t } from '../text/words.ts'

/** Microsoft Graph's v1.0 API, which a path given to askGraph is asked of. */
export let GRAPH = 'https://graph.microsoft.com/v1.0/'

/** Points Graph, its v1.0 API at `url` (ending in /) and its beta beside it, at a stand-in server (tests and demos). */
export const useGraph = (url: string) => (GRAPH = url)

/** The URL of `path` in Graph's beta API, which has what v1.0 lacks. */
export const betaOf = (path: string) => `${GRAPH.replace(/v1\.0\/$/, '')}beta/${path}`

// Microsoft accounts send through Graph, which works without SMTP AUTH enabled on the mailbox (unlike SMTP).
export const GRAPH_SEND_SCOPE = 'https://graph.microsoft.com/Mail.Send'
// The auto-reply and inbox rules. Rules reference folders by Graph ID, which only reading the folders provides.
// Sign-in requests these with mail.
export const MAILBOX_SCOPES = 'https://graph.microsoft.com/MailboxSettings.ReadWrite https://graph.microsoft.com/Mail.ReadBasic'
// Reporting mail as junk or not junk like Outlook's Report button, which trains Microsoft's filter (junkreport.ts). Mail
// itself stays on IMAP; this is for what only Graph can do to a message.
export const MAIL_WRITE_SCOPE = 'https://graph.microsoft.com/Mail.ReadWrite'
// Shared mailboxes (GROUPS.md), opened and sent from through the account of someone with Full Access: reading their
// folders through Graph and sending from them. People can allow both themselves; adding a shared mailbox asks.
export const SHARED_READ_SCOPE = 'https://graph.microsoft.com/Mail.Read.Shared'
export const SHARED_SEND_SCOPE = 'https://graph.microsoft.com/Mail.Send.Shared'
// The people and groups the user writes to most, from which the organisation's groups and distribution lists are
// suggested as recipients (groups.ts); people can allow it themselves.
export const PEOPLE_SCOPE = 'https://graph.microsoft.com/People.Read'
// Finding an organisation group by address and listing its members (with addresses, via users' basic profiles); only an
// admin can allow it.
export const GROUP_MEMBERS_SCOPES = ['https://graph.microsoft.com/GroupMember.Read.All', 'https://graph.microsoft.com/User.ReadBasic.All']
// Colleagues' pictures, titles and departments; only an organisation's admin can allow them (contacts/outlook.ts).
export const PHOTO_SCOPE = 'https://graph.microsoft.com/ProfilePhoto.Read.All'
export const PROFILE_SCOPE = 'https://graph.microsoft.com/User.Read.All'
// The account's own Outlook contacts, read-only, for People (contacts/outlook.ts). People can allow it themselves where their
// organisation permits; sign-in doesn't request it, so the approval mail needs never waits on it.
export const CONTACTS_SCOPE = 'https://graph.microsoft.com/Contacts.Read'
// Saving someone to contacts, on user request (save-contact.ts); requested separately on first use.
export const CONTACTS_WRITE_SCOPE = 'https://graph.microsoft.com/Contacts.ReadWrite'
// Calendars (mscal.ts), read now and used later to answer invitations. Sign-in doesn't request it, so the approval
// organisations give for mail is unchanged; showing an account's calendars requests it.
export const CALENDAR_SCOPE = 'https://graph.microsoft.com/Calendars.ReadWrite'
// A shared mailbox's calendar, which its members can allow themselves like its mail.
export const SHARED_CALENDAR_SCOPE = 'https://graph.microsoft.com/Calendars.ReadWrite.Shared'
// Microsoft To Do (mstodo.ts), requested separately like calendars when an account's tasks are first shown.
export const TASKS_SCOPE = 'https://graph.microsoft.com/Tasks.ReadWrite'
// Names of OneDrive and SharePoint files a link pasted into the composer points to (doclinks.ts); sign-in requests it.
export const FILES_SCOPE = 'https://graph.microsoft.com/Files.Read.All'
// Files too large to send are uploaded to the user's own OneDrive and linked instead (cloudfiles.ts); sign-in requests it.
export const UPLOAD_SCOPE = 'https://graph.microsoft.com/Files.ReadWrite'

/**
 * Whether `error` is Microsoft refusing a token for scopes not granted yet: AADSTS65001 when no one has consented to them,
 * others, such as AADSTS90094, when only an admin can.
 */
export const notConsented = (error: unknown) => /AADSTS\d+/.test((error as Error)?.message ?? '')

/** Graph's path for a user other than the signed-in one, by address: `users/<address>`. */
export const graphUser = (address: string) => `users/${encodeURIComponent(address).replace('%40', '@')}`

/**
 * Sends `raw` MIME from the signed-in mailbox, or with `shared` from that shared mailbox. Graph reads the recipients (Bcc
 * included) from the headers and files a copy in Sent Items of the sending mailbox. A From of another mailbox goes out as
 * that mailbox where Exchange gives the user Send As or Send on Behalf rights; the copy then lands in the user's own
 * Sent Items.
 */
export async function sendMime(token: string, raw: Buffer, shared?: string) {
  const from = shared ? graphUser(shared) : 'me'
  const response = await fetch(`${GRAPH}${from}/sendMail`, {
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
