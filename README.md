# Inbox

A small native Mac mail client for IMAP and SMTP accounts, laid out like Gmail with the reading pane on the right: one inbox for all accounts, each account's folders below, search, stars, archive and Gmail's keyboard shortcuts. Mail stays on the server; nothing is cached on disk. Passwords and Microsoft sign-in tokens live in the login keychain.

Built on [SwiftMail](https://github.com/Cocoanetics/SwiftMail) for IMAP and SMTP.

## Build

Needs Xcode (the SwiftUI macros ship with it, not with the Command Line Tools).

```bash
scripts/bundle.sh
```

This builds `~/Applications/Inbox.app`. The app is signed ad hoc, so after each rebuild macOS asks once whether Inbox may read its keychain items; choose *Always Allow*.

## Accounts

Add accounts under *Inbox → Settings* (⌘,). The connection is tested before an account is saved.

**Gmail.** Create an [app password](https://myaccount.google.com/apppasswords) (needs 2-Step Verification) and enter it instead of your Google password.

**Microsoft 365.** Exchange Online accepts only OAuth, which needs an app registration in Microsoft Entra:

1. In the [Entra admin center](https://entra.microsoft.com), open *App registrations → New registration*. Supported account types: *Accounts in any organizational directory*.
2. Add the redirect URI `com.fynsta.inbox://oauth` under the platform *Mobile and desktop applications*.
3. Under *API permissions*, add the delegated Microsoft Graph permissions `IMAP.AccessAsUser.All`, `SMTP.Send` and `offline_access`.
4. Copy the *Application (client) ID* into the account form. Leave the tenant at `organizations`, or enter your organisation's domain.

If your organisation blocks user consent, an admin has to grant it once. Sending also needs *Authenticated SMTP* enabled for the mailbox (Exchange admin center → mailbox → *Manage email apps*).

**Other hosts** (IONOS, Strato, …): enter the IMAP and SMTP servers from the host's help pages. Port 993 and 465 use TLS from the start, any other port STARTTLS; plain text is allowed only to `localhost`. Sent mail is copied to the Sent folder over IMAP, which Gmail and Exchange do themselves.

## Keyboard

In the message list: `j`/`k` next and previous, `/` search, `e` archive, `#` delete, `s` star, `U` mark unread, `r` reply, `a` reply all, `f` forward, `c` compose. ⌘N new message, ⌘R refresh, ⌘↩ send.
