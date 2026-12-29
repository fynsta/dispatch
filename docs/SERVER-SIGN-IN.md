# Signing in with a Dispatch server

## Built: browsers

With `DISPATCH_UI=1` the server serves the app's page, and a browser signs in to it with the server's token
(`server/authorizing.ts`, `server/browsers.ts`, `server/api/session.ts`):

- `POST /api/sign-in` sets a cookie (`HttpOnly`, `SameSite=Strict`, for `/api` alone, `Secure` over `https://`). Plain
  `http://` is refused except from the machine itself.
- The session lasts until it signs out or goes 30 days unused. `browsers.json` keeps a hash of each cookie's key, what
  the browser said it is, and when it signed in and was last used.
- Settings → Dispatch server on the page lists the signed-in browsers with *Sign out*; `DELETE /api/browsers/:id`.
- Twenty wrong tokens from one address in ten minutes lock it out until they age out; only a token actually sent
  counts, so a browser whose session ran out locks nobody out.

## Plan: signing in from another Mac

A design for setting up Dispatch on another Mac by signing in with your Dispatch server, instead of adding every account
again: its address, its token and a second step, and the accounts, their passwords and sign-ins, and the settings that
belong to you rather than to one Mac come down from the server. Nothing of it is built yet: no token per Mac, no
authenticator app.

A code at the browser's sign-in is left out on purpose: the one shared token still opens the whole API through the
`x-dispatch-token` header, so it would stop no one until Macs have tokens of their own.

Today linking goes one way (see the README's *On a server of your own* and [server/link.ts](../server/link.ts)): a Mac hands
the server its accounts with their secrets, the filters, muted conversations, calendar choices and Settings → Booking,
and the server keeps them to run jobs and booking pages. No route hands an account back, and `settings.json` never goes
to the server. This design turns the server into where your accounts and settings live, with every Mac signed in to it a
copy.

## What it looks like

- **The welcome screen** offers *Sign in with a Dispatch server* beside adding an account. It asks for the address and
  the token, as Settings → Dispatch server does, then for the second step (below).
- Once through, the accounts appear and sync as if added here, each into this Mac's own copy, so lists and search are as
  fast and work offline as on the first Mac. Settings that travel are taken as they are on the server.
- **Settings → Dispatch server** lists the Macs signed in, each by its name and when it was last seen, with *Sign out*
  beside each but this one.
- A Mac already set up that links later is asked once whether to keep its own accounts and settings, or take the
  server's; either way the two sets become one, the server's winning where both have the same thing.

## The second step

The token alone gives everything to whoever sees it. Today that is already a lot (a browser signed in with it, where
`DISPATCH_UI=1`, reads and sends mail), but every password and sign-in, kept on a machine of theirs, is more: it outlives changing the
token. So handing secrets out needs a second step, and the server refuses without one.

**Off until turned on.** Settings → Dispatch server → *Let other Macs sign in* is off at first, so a server linked today
hands out nothing more than it does now. Turning it on offers to set up an authenticator app, below, and says that
without one a Mac lost, with no other signed in, leaves no way in; turning it off signs no Mac out but lets no new one
in.

Two ways through, either one enough:

- **An authenticator app** (TOTP, RFC 6238: 1Password, Google Authenticator, the Passwords app on the Mac). Setting it
  up shows a QR code and the secret beneath it, made by the server and shown once, then asks for a code to check
  it was saved. Ten recovery codes, each good once, are shown with it to keep. This is the way that works when no other
  Mac does: the one lost, stolen or dead is the reason to sign in elsewhere.
- **Approval on a Mac already signed in**, for when it is at hand. The new Mac shows a six-digit code and its name; the
  others, those awake, say *A Mac wants to sign in: Fynn's MacBook Air* with the same code and *Allow* / *Deny*. The code
  is a short hash of the key the new Mac made for this sign-in (below), so allowing one request can't let another in,
  and checking that the codes match is the whole of what the user has to do.

Five wrong codes from anywhere lock signing in for fifteen minutes, which the log and the signed-in Macs say. A code
used once isn't taken again. A request not allowed in ten minutes lapses.

**What isn't offered.** A code by mail would be read in the mail it protects; one by SMS needs a provider and a number.
Passkeys would be the best second step, but Electron doesn't offer the Mac's own (Touch ID, iCloud Keychain) to a page,
so they wait until it does.

## What goes over, and how

1. The new Mac makes a key pair (X25519) for this sign-in and sends its public half with its name: `POST
   /api/link/sign-in` with the token, answered with a request id.
2. The authenticator code, or an *Allow* on another Mac (`POST /api/link/sign-in/:id/allow`), lets the request through.
3. The server answers with a token of this Mac's own and the accounts with their secrets, sealed to the new Mac's key,
   so they are never in a response in the clear, over `https://` already. The new Mac puts the secrets in its keychain as
   adding an account does, and from then on uses its own token.

**A token for each Mac.** Each Mac signed in gets a token of its own, which Settings' *Sign out* takes away. The
server's token stays what links a Mac and starts a sign-in; a Mac signed out answers 401 with `signedOut`, and takes its
accounts off itself and goes back to the welcome screen, as signing out should mean. A Mac signed out while off the
network keeps what it has until it next reaches the server; nothing can reach into a Mac that never answers, which the
dialog says.

Macs linked today keep using the server's token until they next reach a server with this built, and get one of their
own then.

## Several Macs

Today each Mac acts as the only one: `handOver` takes off the server any account it handed and no longer has, and
`unlink` takes every account, the muted conversations, the filters and Booking off it. With two Macs, either would cut
the other off. So:

- **The accounts are the server's.** Adding one on any Mac adds it on the server, which tells the others, and they add
  it too. Removing one asks *Remove from every Mac?*; there is no taking it off the server alone, as the next Mac to sign
  in would get it back.
- **A new sign-in on one Mac goes to all.** A password changed or an account signed in again goes to the server as now,
  and the others take the new secret. Microsoft rotates refresh tokens as it hands out access tokens, and each Mac and the
  server refresh on their own; the tokens it hands out keep working until they expire, so they don't need to agree,
  and one revoked is mended by signing in again on any Mac.
- **Unlinking becomes signing out**, of this Mac alone: what it handed stays on the server for the others. Jobs made here
  are already on the server and stay there. *Take everything off the server*, beneath it, does what unlinking does today,
  bringing the jobs back to this Mac and signing every other Mac out, and asks first.
- **Changes come down as they happen**, through the stream `listen()` in `link.ts` already holds open; a Mac asleep
  catches up when it wakes. Each part that travels (each account, the saved searches, the snippets, the shortcuts, …)
  carries a version the server counts up, and the newest write of a part wins. Merging within a part, such as two
  snippets added on two Macs at once, can come later if it turns out to matter.

## What travels and what stays

Settings that are about you travel; those about this Mac, its screen, its files or its copy of the mail, stay.

| Travels | Stays on each Mac |
| --- | --- |
| Accounts, their secrets, send-as addresses, signatures | Panel sizes (`sizes`) |
| Saved searches and splits, snippets, templates | The server itself (`server`) and this Mac's token |
| Shortcuts as rebound (`keys`) | Spotlight, the Dock's badge, updating itself |
| Notifications, once, at the first sign-in | Notifications after that |
| Appearance, language, list order, marking read, Undo Send, read receipts, images, blocked senders, folder colours | How long mail is kept (`keepMail`), the copy itself |
| Filters, muted conversations, calendar choices, Booking (already handed) | Dictation's engines and Whisper models (the languages could travel) |
| AI's provider and model, and its key with the other secrets | Recent searches |
| Feeds followed and their folders (not their items) | Shortcuts' key (`shortcuts.json`) |
| | S/MIME and PGP keys, which never leave a Mac |

Tasks kept on this Mac (`tasks.db`) travel in a later phase; tasks in CalDAV, Google Tasks or To Do come with their
accounts. Notifications are taken once, when a Mac first signs in, so it starts as the others do, and then stay its own:
which accounts notify may well differ between a desk and a laptop.

## Phases

1. **Signing in, and several Macs.** A token for each Mac, the list of Macs and *Sign out*, the authenticator and
   approval, *Sign in with a Dispatch server* on the welcome screen with the accounts and their secrets, and the
   accounts being the server's. These go together: signing a second Mac in without changing unlinking would let either
   take the other's accounts away.
2. **Settings that travel**, as in the table, both ways, and the one question to a Mac already set up that links.
3. **Tasks on this Mac and feeds**, and whatever turned out to want merging within a part.

## Decided

- Either way through is enough on its own: the authenticator app is offered, not required, so approval from a Mac
  suffices for someone who never loses one.
- A Mac signed out from another takes its accounts off itself, secrets and copy of the mail, the next time it reaches
  the server.
- Notifications don't travel, but a Mac signing in for the first time starts with the server's.
- A file to carry settings by hand, for anyone without a server, is built apart from this: Export
  settings and Import settings.
