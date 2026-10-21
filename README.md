# Dispatch

A keyboard-first Mac mail client in the style of Superhuman, for Gmail, Microsoft 365 and any IMAP host: one inbox across accounts, split by account, a command palette (⌘K) for every action and folder, and Superhuman's shortcuts (`?` lists them). Mail stays on the server.

- **Conversations.** Replies group into one row and read as one thread, with your answers from Sent (or Gmail's All Mail) in between; read messages fold to a line.
- **Triage in bulk.** `X` picks conversations, `⇧J`/`⇧K` extend the pick, `⌘A` picks all; `E`, `#`, `S`, `⇧U`, `V` (move to folder) and `!` (spam, or not spam in Spam) act on all of them.
- **Undo.** `Z` takes back the last Done, Delete, move, star or read change, and a send for five seconds after it.
- **Drafts.** What you write is saved to the account's Drafts folder as you go; opening a draft carries on with it.
- **Recipients.** To, Cc and Bcc suggest the people you write to and hear from.
- **New mail.** Each inbox is watched with IMAP IDLE, so mail shows up as it arrives, with a notification while Dispatch is in the background.

Electron, with [ImapFlow](https://github.com/postalsys/imapflow), [Nodemailer](https://nodemailer.com) and [mailparser](https://github.com/nodemailer/mailparser) behind a React UI.

## Build

```bash
npm install
npm run package
```

This installs `~/Applications/Dispatch.app`, signed ad hoc.

## Accounts

Type your address: Dispatch signs in to Gmail and Google Workspace with Google, to Microsoft 365 and Outlook.com with Microsoft, and asks other hosts for a password, with their servers looked up in Thunderbird's provider database. Every remote connection uses TLS; plain text is allowed only to `localhost`.

Google and Microsoft sign-in need the app registered with them once. Their IDs go in `~/Library/Application Support/Dispatch/oauth.json`:

```json
{ "google": { "clientId": "…", "clientSecret": "…" }, "microsoft": { "clientId": "…" } }
```

**Google.** In the [Google Cloud console](https://console.cloud.google.com), create a project and open *Google Auth Platform*. Under *Data access*, add the scope `https://mail.google.com/`; under *Clients*, create a *Desktop app* client and copy its ID and secret; under *Audience*, publish the app. Publishing needs a homepage and a privacy policy on a domain you own, entered under *Branding* with the domain under *Authorized domains*; `site/` has both pages, served at [dispatch.fynnstarke.com](https://dispatch.fynnstarke.com/). Unpublished, Google ends every sign-in after seven days. Published but unverified, Google shows a warning at sign-in and allows 100 accounts in total.

**Microsoft.** In the [Entra admin center](https://entra.microsoft.com), open *App registrations → New registration* and allow accounts in any organisational directory and personal Microsoft accounts. Add the redirect URI `http://localhost/oauth/callback` on the *Mobile and desktop applications* platform, and the delegated Microsoft Graph permissions `IMAP.AccessAsUser.All`, `Mail.Send`, `offline_access`, `openid`, `email` and `profile`. Dispatch reads over IMAP and sends through Graph, so mailboxes need IMAP (on by default) but not SMTP AUTH. Most organisations only let users approve the mail apps Microsoft lists, so their admin approves Dispatch once.

## Security

Passwords and sign-in tokens are encrypted with a key macOS keeps in the Keychain. The window talks to a server on `127.0.0.1` that answers only requests carrying the token it was opened with. Mail is shown in a frame without scripts; links open in the browser. The frame loads nothing from the web, so tracking pixels learn nothing, until you show a message's images or allow them for its sender.

## Development

```bash
npm run backend   # the server alone, no window: prints the URL with its token
npm run dev       # the UI with hot reload on http://localhost:5173/?token=…
```
