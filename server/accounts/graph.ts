export const GRAPH = 'https://graph.microsoft.com/v1.0/'

export const betaOf = (path: string) => `https://graph.microsoft.com/beta/${path}`

export const GRAPH_SEND_SCOPE = 'https://graph.microsoft.com/Mail.Send'
export const MAILBOX_SCOPES = 'https://graph.microsoft.com/MailboxSettings.ReadWrite https://graph.microsoft.com/Mail.ReadBasic'
export const MAIL_WRITE_SCOPE = 'https://graph.microsoft.com/Mail.ReadWrite'
export const SHARED_READ_SCOPE = 'https://graph.microsoft.com/Mail.Read.Shared'
export const SHARED_SEND_SCOPE = 'https://graph.microsoft.com/Mail.Send.Shared'
export const PEOPLE_SCOPE = 'https://graph.microsoft.com/People.Read'
export const GROUP_MEMBERS_SCOPES = ['https://graph.microsoft.com/GroupMember.Read.All', 'https://graph.microsoft.com/User.ReadBasic.All']
export const PHOTO_SCOPE = 'https://graph.microsoft.com/ProfilePhoto.Read.All'
export const PROFILE_SCOPE = 'https://graph.microsoft.com/User.Read.All'
export const CONTACTS_SCOPE = 'https://graph.microsoft.com/Contacts.Read'
export const CONTACTS_WRITE_SCOPE = 'https://graph.microsoft.com/Contacts.ReadWrite'
export const CALENDAR_SCOPE = 'https://graph.microsoft.com/Calendars.ReadWrite'
export const SHARED_CALENDAR_SCOPE = 'https://graph.microsoft.com/Calendars.ReadWrite.Shared'
export const TASKS_SCOPE = 'https://graph.microsoft.com/Tasks.ReadWrite'
export const FILES_SCOPE = 'https://graph.microsoft.com/Files.Read.All'
export const UPLOAD_SCOPE = 'https://graph.microsoft.com/Files.ReadWrite'

export const notConsented = (error: unknown) => /AADSTS(?:65001|65004|90094|90095)\b/.test((error as Error)?.message ?? '')

export const graphUser = (address: string) => `users/${encodeURIComponent(address).replace('%40', '@')}`

export const oneDriveAt = (host: string) =>
  host.endsWith('.sharepoint.com') ? 'oneDriveBusiness' : host === '1drv.ms' || host === 'onedrive.live.com' ? 'oneDriveConsumer' : null

export const odataText = (value: string) => `'${value.replace(/'/g, "''")}'`

export function fromGraph(time: { dateTime: string }): string
export function fromGraph(time: { dateTime?: string } | null | undefined): string | null
export function fromGraph(time: { dateTime?: string } | null | undefined) {
  return time?.dateTime ? new Date(`${time.dateTime.replace(/(\.\d+)?Z?$/, '')}Z`).toISOString() : null
}

// Graph gives each occurrence of a series an iCalUId of its own, and all of them the series' uid.
export const eventUid = (event: { uid?: string; iCalUId?: string } | null | undefined): string | undefined => event?.uid ?? event?.iCalUId

export const toGraph = (at: string | number) => ({ dateTime: new Date(at).toISOString().replace(/Z$/, ''), timeZone: 'UTC' })
