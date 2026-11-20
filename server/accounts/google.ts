/** Google's scopes, as graph.ts has Microsoft's. */

// Drive's API, which doclinks.ts and cloudfiles.ts ask.
export const DRIVE = 'https://www.googleapis.com/drive/v3/'

// Mail, which every account needs.
export const GMAIL_SCOPE = 'https://mail.google.com/'
// Changing Gmail's settings (auto-reply, filters, signatures) needs its own scope; reading them needs only the mail scope.
// Signing in requests it together with mail so a new account can change them at once.
export const GMAIL_SETTINGS_SCOPE = 'https://www.googleapis.com/auth/gmail.settings.basic'
// Reading contacts, for pictures and identifying people (pictures.ts).
export const GOOGLE_CONTACTS_READ_SCOPE = 'https://www.googleapis.com/auth/contacts.readonly'
// Adding someone to contacts, on user request (save-contact.ts). It also reads contacts, so an account that has it
// doesn't need GOOGLE_CONTACTS_READ_SCOPE.
export const GOOGLE_CONTACTS_WRITE_SCOPE = 'https://www.googleapis.com/auth/contacts'
// Google Tasks (gtasks.ts).
export const GOOGLE_TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks'
// The account's calendar list and events (gcal.ts), read now and changed later. Mail works without them if they are unticked.
export const GOOGLE_CALENDAR_SCOPES = ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events']
// Guests' busy times for the event editor (gcal.ts `busy`): times only, never what fills them.
export const GOOGLE_FREE_BUSY_SCOPE = 'https://www.googleapis.com/auth/calendar.events.freebusy'
// Names (and similar metadata, never content) of Drive files a link pasted into the composer points to (doclinks.ts).
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.metadata.readonly'
// Files too large to send are uploaded to Drive and linked instead (cloudfiles.ts); covers only files Dispatch creates.
export const GOOGLE_UPLOAD_SCOPE = 'https://www.googleapis.com/auth/drive.file'
