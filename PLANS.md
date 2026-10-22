# Plans

Work for later, with what is already known about it.

## Verify Dispatch's mail access with Google

**When:** before Dispatch goes to more than a few people. Not needed for personal use.

**Why:** Dispatch asks for `https://mail.google.com/`, a restricted scope. Until Google has verified that access, everyone who signs in sees "Google hasn't verified this app" and has to click through *Advanced → Go to Dispatch (unsafe)*, and the project may sign in at most 100 accounts over its lifetime.

**Where things stand (21 October 2026):** Google Cloud project `example-project`, app *Dispatch*, user type External, published. Branding is verified: the stamp logo (`assets/logo-120.png`), [dispatch.fynnstarke.com](https://dispatch.fynnstarke.com/) as homepage, its privacy policy (with Google's Limited Use statement) and terms, and `fynnstarke.com` verified in Search Console. What's missing is the data access verification.

**Steps,** in Google Auth Platform → *Verification Center* → data access:

1. Check that *Data Access* declares exactly the scopes Dispatch requests: `openid`, `email`, `profile`, `https://mail.google.com/` and `https://www.googleapis.com/auth/gmail.settings.basic` (restricted), and `https://www.googleapis.com/auth/contacts.readonly`, `https://www.googleapis.com/auth/contacts.other.readonly`, `https://www.googleapis.com/auth/calendar.calendarlist.readonly` and `https://www.googleapis.com/auth/calendar.events` (sensitive).
2. Choose the application type that fits a mail client.
3. Justify the scope (draft below).
4. Record the demo video (outline below), upload it to YouTube as *Unlisted* and submit the link.
5. Add up to three documentation links, e.g. the homepage and the privacy policy.
6. Answer Google's questions. Expect several weeks, and possibly a request for a security assessment (below).

Once verified, Google re-verifies every 12 months, and adding a restricted scope can require it again.

### Scope justification (draft)

> Dispatch is a desktop mail client for macOS. It connects from the user's Mac directly to Gmail over IMAP (`imap.gmail.com`) and SMTP (`smtp.gmail.com`), authenticating with XOAUTH2. Gmail's IMAP and SMTP servers accept only the `https://mail.google.com/` scope; the narrower Gmail API scopes do not work with these protocols. Dispatch uses the access to show the user's mail, to search, mark, star, move, archive and delete messages, and to send mail the user writes, all at the user's request. With the same scope it reads, through the Gmail API, the user's *Send mail as* addresses and their signatures, auto-reply, filters and labels, to show them in Dispatch, and sets the colors of labels the user recolors. `gmail.settings.basic`, asked for at sign-in with the mail scope, is used only to change the auto-reply, filters and signatures when the user changes them in Dispatch. There is no Dispatch server: mail, tokens and account data never leave the user's Mac, except that an optional feature, off by default, sends the AI provider the user picked, with the user's own key, what the user asks it about and only when they ask: a draft and the message it answers, a conversation to summarize, or the messages a search on the Mac found for a question; and the refresh token is stored encrypted with a key kept in the macOS Keychain. `openid`, `email` and `profile` give the name and address that label the account and appear on outgoing mail. `contacts.readonly` and `contacts.other.readonly` give the pictures of the user's contacts and of the people they have mailed, which Dispatch shows next to their names, as Gmail does; Dispatch reads only their addresses and photos, keeps them in memory on the Mac and never changes the contacts. `calendar.calendarlist.readonly` and `calendar.events` show the user's calendars and their events in Dispatch, and what an invitation clashes with, once the user asks it to show them; Dispatch keeps a copy of the events on the Mac, out of backups, and does not change them yet (answering invitations and making events, at the user's request, are to come).

### Demo video (outline)

In English, recorded on a Mac with a fresh test Gmail account:

1. Open Dispatch, type the Gmail address, click *Continue with Google*.
2. In the browser, show the address bar with the OAuth client ID in the URL and the consent screen with the name *Dispatch* and its logo, listing mail and Gmail settings. Grant access, and show "You are signed in".
3. Back in Dispatch: the inbox loads. Open a message, search, star, archive and delete one, so each use of the scope is visible. Open a message from a contact, so their picture shows next to their name.
4. Open ⌘K → Auto-reply and turn it on, ⌘K → New filter and add one, and change the signature; then show all three in Gmail's settings on the web.
5. Write and send a message, then show it arrived in Gmail's Sent folder on the web.
6. Remove the account in Dispatch, and show that access can also be withdrawn under Google Account → *Third-party apps and services*.

### Security assessment (CASA)

Google requires a paid assessment by an approved lab when an app accesses restricted data "from or through a third-party server". Dispatch has none, so by that wording it should be exempt. Google doesn't say so explicitly for apps that run only on the user's device, though. If Google asks anyway, point to the architecture above before paying for an assessment.

Sources: [Restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification), [App Identity & Branding](https://support.google.com/cloud/answer/13804963).

## Save someone to your contacts

**When:** after People and Outlook contacts have been used for a while; not started.

**Why:** People lists everyone you've written to, but someone you've mailed and never saved stays only in Dispatch. One action, *Save to contacts* in the menu for a person, would put them in the address book your phone uses too, without Dispatch becoming a contacts editor.

**What it would be:**

- *Save to contacts* in the menu for someone who isn't a saved contact, asking which account when there are several Google or Microsoft ones. It writes their name and address, and their organisation where Dispatch knows it, as a new contact; it never changes or deletes one.
- An optional permission per account, which its settings list and ask for, as Outlook contacts are: Google's `https://www.googleapis.com/auth/contacts` (in place of `contacts.readonly` for that account), Microsoft's `Contacts.ReadWrite`. Signing in doesn't ask for them.
- IMAP accounts have no contacts to write to, unless their host offers CardDAV, which would come later if ever.

**Before starting:** the Google scope justification above says Dispatch never changes the contacts; it would say Dispatch adds a contact when the user asks, and the demo video would show it. Adding `contacts` to *Data access* is a sensitive scope, so it goes through verification with the rest.

**Not planned:** editing or deleting contacts, merging duplicates, or syncing both ways. Those would make Dispatch a contacts app, which it isn't meant to be.

## Signed and encrypted mail (S/MIME and PGP)

**When:** not started. S/MIME first, as universities and companies hand out its certificates and Outlook and Apple Mail use it; PGP after, if it is wanted.

**Why:** Dispatch can neither read nor write either. A signed message shows its signature (`smime.p7s`, `signature.asc`) as an attachment, with nothing checked. An encrypted one shows no text at all, only `smime.p7m` or `encrypted.asc`, or the armoured PGP block as its body. Someone who gets encrypted mail has to open another app to read it.

**What it would be:**

- *Reading.* Dispatch decrypts a message when it is opened and checks its signature, and the reader says so beside the sender: *Signed by …*, *Encrypted*, or plainly what is wrong (signed by someone else than the sender, a certificate expired or untrusted, a key it doesn't have). Phishing hints can count a valid signature as the sender's own.
- *Writing.* *Sign* and *Encrypt* in the composer and the palette, with signing on by default for an account that has a certificate. *Encrypt* is possible only when every recipient has a certificate or key, and the composer names those who don't. The copy in Sent is encrypted to yourself as well, so you can read it later; so are drafts, which otherwise sit readable on the server.
- *Sending* stays as it is: `send.js` builds the whole message with `MailComposer`, which would then be signed and wrapped before it goes over SMTP or Graph's `sendMail`, which takes MIME.
- *S/MIME keys* stay in the macOS Keychain, where Apple Mail already finds them, if Dispatch can sign and decrypt through it (`security cms`, or the Security framework) without holding the private key itself; otherwise imported from a `.p12` and kept like the passwords. Recipients' certificates come from the signed mail they've sent, and from the Keychain.
- *PGP* with OpenPGP.js: your key generated or imported, kept encrypted like the passwords; recipients' keys from the Autocrypt headers of mail they've sent, their domain's Web Key Directory, and keys.openpgp.org when you ask. PGP/MIME to send; inline PGP read, never written.

**Before starting:**

- Check that `security cms` (or the framework) signs and decrypts with a Keychain identity without a prompt every time, and what Graph's `sendMail` does with an S/MIME body.
- Decide what the cache keeps. It holds a year's text so search finds it; keeping decrypted text there would leave encrypted mail readable on disk (FileVault aside), not keeping it leaves it unsearchable by its words. Not keeping it, and saying so, is the safer start.
- Tests need certificates and keys made for them, with mail sent between test accounts in Dovecot and Mailpit.
- Google's verification draft and the README's *Security* section would say where keys are kept and that nothing leaves the Mac; `site/reference.html` gets a section.

**Not planned:** being a key manager (signing others' keys, the web of trust, uploading to key servers), Gmail's hosted S/MIME, or encrypting the subject line.
