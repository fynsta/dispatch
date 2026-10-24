/*
 * The words the app shows outside its window, in the menu bar, notifications and the windows' titles, and what the server
 * says itself, such as why signing in failed and the notices the window shows, in the language Settings → General picks,
 * or the system's. As in the UI (ui/src/i18n.ts), text is written in English where it is used, `t('Reply')`, and that
 * English is the key the German table looks it up by; text left out of it shows in English. words.test.js finds what
 * main.js and the server mark, and that every notice is said through `t`.
 */

/** German, by the English. */
export const GERMAN = {
  // main.js: notifications, alerts and windows.
  'New message': 'Neue E-Mail',
  '{n} new messages': '{n} neue E-Mails',
  '(no subject)': '(Kein Betreff)',
  Done: 'Erledigt',
  Reply: 'Antworten',
  '“{subject}” could not be marked done: {error}': '„{subject}“ konnte nicht als erledigt markiert werden: {error}',
  // main.js: spelling, on a right-click.
  'No Guesses Found': 'Keine Vorschläge',
  'Learn Spelling': 'Schreibweise lernen',
  // main.js: reminders of events.
  Today: 'Heute',
  'Now, {time}': 'Jetzt, {time}',
  'In 1 minute, {time}': 'In 1 Minute, {time}',
  'In {n} minutes, {time}': 'In {n} Minuten, {time}',
  'Untitled event': 'Ereignis ohne Titel',
  Join: 'Teilnehmen',
  // main.js: the tray's menu and its tooltip, on Windows and Linux.
  'Open Dispatch': 'Dispatch öffnen',
  'Quit Dispatch': 'Dispatch beenden',
  'Unread mail': 'Ungelesene E-Mails',
  '{n} unread': '{n} ungelesen',
  // main.js: reminders of tasks, and each morning's.
  'Untitled task': 'Aufgabe ohne Titel',
  'Due {time}': 'Fällig {time}',
  Reminder: 'Erinnerung',
  Tomorrow: 'Morgen',
  '“{title}” could not be changed: {error}': '„{title}“ konnte nicht geändert werden: {error}',
  '1 task due today': '1 Aufgabe heute fällig',
  '{n} tasks due today': '{n} Aufgaben heute fällig',
  ' and {n} more': ' und {n} weitere',
  // main.js: the folder Save all saves attachments into.
  'Save All Attachments': 'Alle Anhänge sichern',
  Save: 'Sichern',
  // main.js: the menu bar, its own commands.
  'Settings…': 'Einstellungen…',
  'Appearance…': 'Erscheinungsbild…',
  'Signatures, Snippets and Templates…': 'Signaturen, Textbausteine und Vorlagen…',
  'Send-as Addresses…': 'Absenderadressen…',
  File: 'Ablage',
  Compose: 'Neue E-Mail',
  Search: 'Suchen',
  'Save Search…': 'Suche sichern…',
  'Save as PDF…': 'Als PDF sichern…',
  'Save as .eml…': 'Als .eml sichern…',
  'Save Conversation as mbox…': 'Konversation als mbox sichern…',
  'Save All Attachments…': 'Alle Anhänge sichern…',
  'Import Mail into This Folder…': 'E-Mails in diesen Ordner importieren…',
  'Export This Folder as mbox…': 'Diesen Ordner als mbox exportieren…',
  'Print…': 'Drucken…',
  'Add Account…': 'Konto hinzufügen…',
  View: 'Darstellung',
  'Command Palette': 'Befehlspalette',
  'Show or Hide Sidebar': 'Seitenleiste ein-/ausblenden',
  'Show or Hide Person Panel': 'Personenbereich ein-/ausblenden',
  Refresh: 'Aktualisieren',
  Message: 'E-Mail',
  'Move to Folder…': 'In Ordner bewegen…',
  'Snooze…': 'Zurückstellen…',
  'Mute or Unmute': 'Stummschalten ein/aus',
  Unsubscribe: 'Abbestellen',
  'Mark as Spam': 'Als Spam markieren',
  'Show Original': 'Original anzeigen',
  'Keyboard Shortcuts': 'Tastaturkurzbefehle',
  'Check for Updates…': 'Nach Updates suchen …',
  // main.js: the standard menus, whose labels Electron gives in English only.
  'About {name}': 'Über {name}',
  Services: 'Dienste',
  'Hide {name}': '{name} ausblenden',
  'Hide Others': 'Andere ausblenden',
  'Show All': 'Alle einblenden',
  'Quit {name}': '{name} beenden',
  'Close Window': 'Fenster schließen',
  Edit: 'Bearbeiten',
  Undo: 'Widerrufen',
  Redo: 'Wiederholen',
  Cut: 'Ausschneiden',
  Copy: 'Kopieren',
  Paste: 'Einsetzen',
  'Paste and Match Style': 'Einsetzen und Stil anpassen',
  Delete: 'Löschen',
  'Select All': 'Alles auswählen',
  Speech: 'Sprachausgabe',
  'Start Speaking': 'Sprechen starten',
  'Stop Speaking': 'Sprechen stoppen',
  'Toggle Full Screen': 'Vollbildmodus ein/aus',
  'Actual Size': 'Originalgröße',
  'Zoom In': 'Vergrößern',
  'Zoom Out': 'Verkleinern',
  Window: 'Fenster',
  Minimize: 'Im Dock ablegen',
  'Minimize Window': 'Fenster minimieren',
  Zoom: 'Zoomen',
  'Bring All to Front': 'Alle nach vorne bringen',
  // main.js: windows of their own.
  'New Window': 'Neues Fenster',
  'Open in New Window': 'In neuem Fenster öffnen',
  'Calendar in New Window': 'Kalender in neuem Fenster',
  'Tasks in New Window': 'Aufgaben in neuem Fenster',
  'People in New Window': 'Personen in neuem Fenster',
  Help: 'Hilfe',
  // discover.js: signing in to a host by password, and what went wrong.
  'Enter your full email address.': 'Gib deine vollständige E-Mail-Adresse ein.',
  'iCloud takes an app-specific password here, not your Apple Account’s, which Apple lets no other mail app use, Outlook’s included: make one in your Apple Account, under Sign-In and Security → App-Specific Passwords.':
    'iCloud nimmt hier ein app-spezifisches Passwort, nicht das deines Apple Accounts, das Apple keine andere Mail-App nutzen lässt, auch Outlook nicht: Erstelle eines in deinem Apple Account unter „Anmeldung und Sicherheit“ → „App-spezifische Passwörter“.',
  'Yahoo takes an app password here, not your usual one: make one in your Yahoo account’s security settings.':
    'Yahoo nimmt hier ein App-Passwort, nicht dein übliches: Erstelle eines in den Sicherheitseinstellungen deines Yahoo-Kontos.',
  'AOL takes an app password here, not your usual one: make one in your AOL account’s security settings.':
    'AOL nimmt hier ein App-Passwort, nicht dein übliches: Erstelle eines in den Sicherheitseinstellungen deines AOL-Kontos.',
  'Fastmail takes an app password here, not your usual one: make one in Fastmail’s settings, under Privacy & Security.':
    'Fastmail nimmt hier ein App-Passwort, nicht dein übliches: Erstelle eines in den Einstellungen von Fastmail unter „Privacy & Security“.',
  'GMX lets mail apps in once IMAP is turned on: in GMX’s mail settings, under POP3 & IMAP.':
    'GMX lässt Mail-Apps herein, sobald IMAP eingeschaltet ist: in den E-Mail-Einstellungen von GMX unter „POP3 & IMAP“.',
  'WEB.DE lets mail apps in once IMAP is turned on: in WEB.DE’s mail settings, under POP3/IMAP.':
    'WEB.DE lässt Mail-Apps herein, sobald IMAP eingeschaltet ist: in den E-Mail-Einstellungen von WEB.DE unter „POP3/IMAP“.',
  'Check it, and the username under Server settings; some hosts take an app password for mail apps.':
    'Prüfe es und den Benutzernamen unter „Servereinstellungen“; manche Anbieter nehmen für Mail-Apps ein App-Passwort.',
  '{host} did not take the password for {user}. {hint}': '{host} hat das Passwort für {user} nicht angenommen. {hint}',
  'There is no {name} server {host}, or this Mac is offline. Check its name under Server settings.':
    'Es gibt keinen {name}-Server {host}, oder dieser Mac ist offline. Prüfe seinen Namen unter „Servereinstellungen“.',
  '{host} shows a certificate this Mac doesn’t trust, so Dispatch won’t send it the password. Check the {name} server’s name under Server settings.':
    '{host} zeigt ein Zertifikat, dem dieser Mac nicht vertraut, darum schickt Dispatch ihm das Passwort nicht. Prüfe den Namen des {name}-Servers unter „Servereinstellungen“.',
  '{host} did not start a secure connection on port {port}. IMAP usually takes 993; check the port under Server settings.':
    '{host} hat auf Port {port} keine sichere Verbindung aufgebaut. IMAP nimmt meist 993; prüfe den Port unter „Servereinstellungen“.',
  '{host} did not start a secure connection on port {port}. SMTP usually takes 465 or 587; check the port under Server settings.':
    '{host} hat auf Port {port} keine sichere Verbindung aufgebaut. SMTP nimmt meist 465 oder 587; prüfe den Port unter „Servereinstellungen“.',
  '{host} did not answer on port {port}. Check the {name} server and port under Server settings, or try again in a moment.':
    '{host} hat auf Port {port} nicht geantwortet. Prüfe {name}-Server und Port unter „Servereinstellungen“ oder versuch es gleich noch einmal.',
  '{host} would not let Dispatch in: {error}': '{host} hat Dispatch nicht hereingelassen: {error}',
  '{host} would not let Dispatch in.': '{host} hat Dispatch nicht hereingelassen.',
  // link.js: linking to a Dispatch server, and its address for booking.
  'That isn’t an address.': 'Das ist keine Adresse.',
  'People book through it from anywhere, so it needs an https:// address.': 'Gebucht wird darüber von überall, darum braucht er eine https://-Adresse.',
  'That address is this machine’s own, which nobody else reaches.': 'Diese Adresse gehört diesem Rechner selbst, niemand sonst erreicht sie.',
  'That is a Tailscale address, which only your own devices reach.': 'Das ist eine Tailscale-Adresse, die nur deine eigenen Geräte erreichen.',
  'That address is a private network’s, which people outside don’t reach.': 'Diese Adresse gehört zu einem privaten Netzwerk, das andere nicht erreichen.',
  'Link Dispatch to a server first.': 'Verbinde Dispatch zuerst mit einem Server.',
  'Booking needs a Dispatch server with a public address.': 'Buchen braucht einen Dispatch-Server mit öffentlicher Adresse.',
  'The server didn’t take the token.': 'Der Server hat das Token nicht angenommen.',
  'The server answered {status}.': 'Der Server hat mit {status} geantwortet.',
  'Passwords go to the server, so it needs an https:// address (or http:// on this Mac or over Tailscale).':
    'Passwörter gehen an den Server, darum braucht er eine https://-Adresse (oder http:// auf diesem Mac oder über Tailscale).',
  'No Dispatch server answers at {host}.': 'Unter {host} antwortet kein Dispatch-Server.',
  'What answers at {host} isn’t a Dispatch server.': 'Was unter {host} antwortet, ist kein Dispatch-Server.',
  'The server can’t be reached to take back what it runs ({error}).': 'Der Server ist nicht erreichbar, um zurückzuholen, was er erledigt ({error}).',
  // outbox.js: what was done offline, once the server answers.
  '{account} is back, but would not do all you did offline: {refused}.': '{account} ist wieder da, hat aber nicht alles angenommen, was du offline getan hast: {refused}.',
  '{account} is back. What you did offline is done.': '{account} ist wieder da. Was du offline getan hast, ist erledigt.',
  '{account} can’t be reached. Dispatch does what you do once it can.': '{account} ist nicht erreichbar. Dispatch erledigt, was du tust, sobald es geht.',
  'the server did not make the folder “{name}”': 'der Server hat den Ordner „{name}“ nicht angelegt',
  '“{subject}”': '„{subject}“',
  'a message': 'eine E-Mail',
  '{n} messages': '{n} E-Mails',
  'a conversation': 'eine Konversation',
  '{n} conversations': '{n} Konversationen',
  'Mark {which} read': '{which} als gelesen markieren',
  'Mark {which} unread': '{which} als ungelesen markieren',
  'Star {which}': '{which} markieren',
  'Unstar {which}': 'Markierung von {which} entfernen',
  'Mark {which} answered': '{which} als beantwortet markieren',
  'Mark {which} not answered': '{which} als nicht beantwortet markieren',
  'Mark {which} forwarded': '{which} als weitergeleitet markieren',
  'Mark {which} not forwarded': '{which} als nicht weitergeleitet markieren',
  'Archive {which}': '{which} archivieren',
  'Delete {which}': '{which} löschen',
  'Mark as spam {which}': '{which} als Spam markieren',
  'Move to Inbox {which}': '{which} in den Posteingang bewegen',
  'Label {what} {labels}': 'Label {labels} für {what} vergeben',
  'Take {labels} off {what}': 'Label {labels} von {what} entfernen',
  'Delete a draft': 'Einen Entwurf löschen',
  'Make the folder “{name}”': 'Den Ordner „{name}“ anlegen',
  'Rename “{from}” to “{to}”': '„{from}“ in „{to}“ umbenennen',
  'Delete the folder “{name}”': 'Den Ordner „{name}“ löschen',
  'Move {which} back': '{which} zurückbewegen',
  'Delete {which} for good': '{which} endgültig löschen',
  'Move {which} to {folder}': '{which} nach {folder} bewegen',
  // schedule.js and index.js: mail sent later, followed up, or kept as Dispatch quit.
  'your message': 'deine E-Mail',
  'A message without a subject': 'Eine E-Mail ohne Betreff',
  'No reply yet to {name}.': 'Noch keine Antwort auf {name}.',
  'No reply yet to {name}; it is back in your inbox.': 'Noch keine Antwort auf {name}; sie ist wieder in deinem Posteingang.',
  '{name} may or may not have been sent: the connection broke while it was ({error}). It is in Drafts; look in Sent before sending it again.':
    '{name} wurde vielleicht gesendet, vielleicht nicht: Die Verbindung brach dabei ab ({error}). Sie ist in „Entwürfe“; sieh in „Gesendet“ nach, bevor du sie noch einmal sendest.',
  '{name} was not sent ({error}). It is in Drafts.': '{name} wurde nicht gesendet ({error}). Sie ist in „Entwürfe“.',
  'Sent {name}, but its copy could not be saved to Sent ({error}).': '{name} gesendet, aber die Kopie konnte nicht in „Gesendet“ gesichert werden ({error}).',
  'Sent {name}': '{name} gesendet',
  '{name} may or may not have been sent: Dispatch stopped while sending it. It is in Drafts; look in Sent before sending it again.':
    '{name} wurde vielleicht gesendet, vielleicht nicht: Dispatch wurde beim Senden beendet. Sie ist in „Entwürfe“; sieh in „Gesendet“ nach, bevor du sie noch einmal sendest.',
  '{name} was not sent: its account was removed from Dispatch. It is kept: edit it to send it from another account.':
    '{name} wurde nicht gesendet: Ihr Konto wurde aus Dispatch entfernt. Sie bleibt erhalten: Bearbeite sie, um sie von einem anderen Konto zu senden.',
  '{name}, still open when Dispatch quit, is in Drafts, not sent.': '{name}, beim Beenden von Dispatch noch offen, ist in „Entwürfe“, nicht gesendet.',
  '{name} is in Drafts now.': '{name} ist jetzt in „Entwürfe“.',
  'its account was removed from Dispatch': 'ihr Konto wurde aus Dispatch entfernt',
  // index.js: an invitation, an import, a signature.
  'The invitation to “{event}” could not be sent: {error}': 'Die Einladung zu „{event}“ konnte nicht gesendet werden: {error}',
  'Importing… {n} messages so far': 'Import läuft … bisher {n} E-Mails',
  'Google hasn’t allowed Dispatch to change Gmail’s settings; the account’s settings ask again.':
    'Google hat Dispatch nicht erlaubt, die Einstellungen von Gmail zu ändern; die Einstellungen des Kontos fragen noch einmal.',
  '{account}’s signature is saved in Dispatch, not in Gmail. {why}': 'Die Signatur von {account} ist in Dispatch gesichert, nicht in Gmail. {why}',
  // tasks.js: changes to tasks that wait for their server.
  Reminders: 'Erinnerungen',
  'An account': 'Ein Konto',
  '{owner} can’t be reached. Dispatch makes your changes to its tasks once it can.': '{owner} ist nicht erreichbar. Dispatch nimmt deine Änderungen an den Aufgaben vor, sobald es geht.',
  '{owner} is back, but would not take all you changed in its tasks: {refused}.': '{owner} ist wieder da, hat aber nicht alle deine Änderungen an den Aufgaben angenommen: {refused}.',
  '{owner} is back. What you changed in its tasks meanwhile is done.': '{owner} ist wieder da. Was du inzwischen an den Aufgaben geändert hast, ist erledigt.',
  'Make “{title}”': '„{title}“ anlegen',
  'Change “{title}”': '„{title}“ ändern',
  'Delete “{title}”': '„{title}“ löschen',
  'The last list on this Mac can’t be deleted.': 'Die letzte Liste auf diesem Mac kann nicht gelöscht werden.',
  // booking.js: a time booked or cancelled, told on the Mac.
  '{name} booked {when}: “{note}”': '{name} hat {when} gebucht: „{note}“',
  '{name} booked {when}.': '{name} hat {when} gebucht.',
  '{name} cancelled {when}.': '{name} hat {when} abgesagt.',
  // booking.js: the mail to the user of a time booked or cancelled.
  'Booked: {event}, {when}': 'Gebucht: {event}, {when}',
  '{name} ({address}) booked {span}.': '{name} ({address}) hat {span} gebucht.',
  'Guests: {guests}': 'Gäste: {guests}',
  'Note: “{note}”': 'Notiz: „{note}“',
  'It is in your calendar, and the invitation went to them. Answering this mail answers {name}.':
    'Der Termin ist in deinem Kalender, und die Einladung ging an sie. Wer auf diese E-Mail antwortet, antwortet {name}.',
  'It is in your calendar, and the invitation went to {name}. Answering this mail answers {name}.':
    'Der Termin ist in deinem Kalender, und die Einladung ging an {name}. Wer auf diese E-Mail antwortet, antwortet {name}.',
  'To cancel it: {link}': 'Zum Absagen: {link}',
  'Cancelled: {event}, {when}': 'Abgesagt: {event}, {when}',
  '{name} ({address}) cancelled {span}. It is gone from your calendar.': '{name} ({address}) hat {span} abgesagt. Der Termin ist aus deinem Kalender entfernt.',
  '{name} cancelled {span}. It is gone from your calendar.': '{name} hat {span} abgesagt. Der Termin ist aus deinem Kalender entfernt.',
  // What the server answers when something can't be done, which the window shows as it comes.
  // Any file: a host or provider that can't be reached, or answers otherwise than asked.
  '{host} took too long to answer.': '{host} hat zu lange nicht geantwortet.',
  'Could not reach {host}.': '{host} war nicht erreichbar.',
  '{host} answered {status}.': '{host} hat mit {status} geantwortet.',
  '{name} answered {status}.': '{name} hat mit {status} geantwortet.',
  '{name} answered {status}: {said}': '{name} hat mit {status} geantwortet: {said}',
  '{name} refused the message ({status}).': '{name} hat die E-Mail abgelehnt ({status}).',
  '{name} cannot be changed from Dispatch.': '{name} kann in Dispatch nicht geändert werden.',
  'That is not a web address.': 'Das ist keine Webadresse.',
  'That is no address.': 'Das ist keine Adresse.',
  'That is not a time.': 'Das ist keine Uhrzeit.',
  'A folder needs a name.': 'Ein Ordner braucht einen Namen.',
  'That file is no longer there.': 'Diese Datei ist nicht mehr da.',
  'No such attachment.': 'Diesen Anhang gibt es nicht.',
  'This message is gone; it may have been moved.': 'Diese E-Mail ist weg; vielleicht wurde sie bewegt.',
  'That event is no longer in the calendar.': 'Dieses Ereignis ist nicht mehr im Kalender.',
  'You are not invited to that event.': 'Du bist zu diesem Ereignis nicht eingeladen.',
  'Dispatch doesn’t know that model.': 'Dispatch kennt dieses Modell nicht.',
  'It couldn’t be decrypted.': 'Sie konnte nicht entschlüsselt werden.',
  'It was changed after it was signed.': 'Sie wurde nach dem Signieren verändert.',
  'Its signature can’t be read.': 'Ihre Signatur kann nicht gelesen werden.',
  // accounts.js
  'That account no longer exists.': 'Dieses Konto gibt es nicht mehr.',
  'No password or sign-in is saved for this account.': 'Für dieses Konto ist kein Passwort und keine Anmeldung gesichert.',
  'This account has no certificate.': 'Dieses Konto hat kein Zertifikat.',
  'This account has no PGP key.': 'Dieses Konto hat keinen PGP-Schlüssel.',
  // addressbooks.js, carddav.js, caldav.js, dav.js, ldap.js: address books and calendars on their servers.
  'An address book is CardDAV or LDAP.': 'Ein Adressbuch ist CardDAV oder LDAP.',
  'Give the directory’s server, such as ldaps://ldap.example.com.': 'Gib den Server des Verzeichnisses an, etwa ldaps://ldap.example.com.',
  'Give the username and password the contacts server signs in with.': 'Gib den Benutzernamen und das Passwort an, mit denen du dich beim Kontakteserver anmeldest.',
  'That address book is no longer there.': 'Dieses Adressbuch ist nicht mehr da.',
  '{name} has no address book Dispatch may add to.': '{name} hat kein Adressbuch, zu dem Dispatch hinzufügen darf.',
  '{host} keeps no calendars for this account.': '{host} führt keine Kalender für dieses Konto.',
  '{host} has no calendars for this account.': '{host} hat keine Kalender für dieses Konto.',
  'There is no calendar server for this account.': 'Für dieses Konto gibt es keinen Kalenderserver.',
  '{host} keeps no contacts for this sign-in.': '{host} führt keine Kontakte für diese Anmeldung.',
  '{host} has no address books for this sign-in.': '{host} hat keine Adressbücher für diese Anmeldung.',
  'Give the address of the contacts server: Dispatch can’t tell it from that username.':
    'Gib die Adresse des Kontakteservers an: Dispatch kann sie aus diesem Benutzernamen nicht ableiten.',
  '{host} did not accept the account’s password for its contacts.': '{host} hat das Passwort des Kontos für seine Kontakte nicht angenommen.',
  '{host} did not accept the account’s password for its calendars.': '{host} hat das Passwort des Kontos für seine Kalender nicht angenommen.',
  '{host} did not accept the password for its contacts.': '{host} hat das Passwort für seine Kontakte nicht angenommen.',
  '{host} did not accept the password.': '{host} hat das Passwort nicht angenommen.',
  'The event was changed elsewhere meanwhile. Try again once it has been fetched.':
    'Das Ereignis wurde inzwischen anderswo geändert. Versuch es noch einmal, sobald es abgerufen ist.',
  'It was changed elsewhere meanwhile. Try again once it has been fetched.': 'Es wurde inzwischen anderswo geändert. Versuch es noch einmal, sobald es abgerufen ist.',
  'The server answered with something that is not a contacts listing.': 'Der Server hat mit etwas geantwortet, das keine Liste von Kontakten ist.',
  'The server answered with something that is not a calendar listing.': 'Der Server hat mit etwas geantwortet, das keine Liste von Kalendern ist.',
  '{host} did not accept that sign-in.': '{host} hat diese Anmeldung nicht angenommen.',
  '{host}’s certificate isn’t trusted: {error}': 'Dem Zertifikat von {host} wird nicht vertraut: {error}',
  '{host} has no entries under that base.': '{host} hat unter dieser Basis keine Einträge.',
  '{host}: {error}': '{host}: {error}',
  'The directory names no base to search under; give one.': 'Das Verzeichnis nennt keine Basis, unter der gesucht wird; gib eine an.',
  // ai.js and speech.js: AI and dictation's providers.
  'the server': 'der Server',
  'AI is off. Settings → AI turns it on.': 'KI ist aus. Einstellungen → KI schaltet sie ein.',
  'Pick a provider in Settings → AI.': 'Wähl unter Einstellungen → KI einen Anbieter.',
  'Settings → AI needs the address of the server.': 'Einstellungen → KI braucht die Adresse des Servers.',
  'Settings → AI needs your {name} key.': 'Einstellungen → KI braucht deinen Schlüssel für {name}.',
  'Pick a model in Settings → AI.': 'Wähl unter Einstellungen → KI ein Modell.',
  'Dispatch doesn’t know that provider.': 'Dispatch kennt diesen Anbieter nicht.',
  'This account': 'Dieses Konto',
  '{account} is left out of AI in Settings → AI.': '{account} ist unter Einstellungen → KI von der KI ausgenommen.',
  'Pick a provider first.': 'Wähl zuerst einen Anbieter.',
  'Add your {name} key first.': 'Füg zuerst deinen Schlüssel für {name} hinzu.',
  'The model declined to write this.': 'Das Modell hat abgelehnt, das zu schreiben.',
  'Nothing answers at {address}. Is the server running?': 'Unter {address} antwortet nichts. Läuft der Server?',
  '{name} can’t be reached. Is this Mac online?': '{name} ist nicht erreichbar. Ist dieser Mac online?',
  'The provider can’t be reached. Is this Mac online?': 'Der Anbieter ist nicht erreichbar. Ist dieser Mac online?',
  '{name} didn’t accept the key.': '{name} hat den Schlüssel nicht angenommen.',
  '{name} says to slow down, or the key has no credit left.': '{name} bittet um weniger Anfragen, oder der Schlüssel hat kein Guthaben mehr.',
  '{name} doesn’t know that model.': '{name} kennt dieses Modell nicht.',
  'Anthropic didn’t accept the key.': 'Anthropic hat den Schlüssel nicht angenommen.',
  'Anthropic didn’t allow this key: {error}': 'Anthropic hat diesen Schlüssel nicht zugelassen: {error}',
  'Anthropic doesn’t know that model.': 'Anthropic kennt dieses Modell nicht.',
  'Anthropic says to slow down. Try again in a moment.': 'Anthropic bittet um weniger Anfragen. Versuch es gleich noch einmal.',
  'Anthropic: {error}': 'Anthropic: {error}',
  'Pick a speech provider in Settings → Writing.': 'Wähl unter Einstellungen → Schreiben einen Sprachanbieter.',
  'Settings → Writing needs the address of the speech server.': 'Einstellungen → Schreiben braucht die Adresse des Sprachservers.',
  'Settings → Writing needs your {name} key.': 'Einstellungen → Schreiben braucht deinen Schlüssel für {name}.',
  'Pick a speech model in Settings → Writing.': 'Wähl unter Einstellungen → Schreiben ein Sprachmodell.',
  // apis.js, cloudfiles.js, gcal.js, gtasks.js, mscal.js, mstodo.js, save-contact.js, send.js: what Google or Microsoft haven't allowed.
  'Google hasn’t allowed Dispatch to change this account’s Gmail settings.': 'Google hat Dispatch nicht erlaubt, die Gmail-Einstellungen dieses Kontos zu ändern.',
  'Microsoft hasn’t allowed Dispatch to see or change this mailbox’s settings.': 'Microsoft hat Dispatch nicht erlaubt, die Einstellungen dieses Postfachs zu sehen oder zu ändern.',
  'Google hasn’t allowed Dispatch to put files in this account’s Drive.': 'Google hat Dispatch nicht erlaubt, Dateien im Drive dieses Kontos abzulegen.',
  'Microsoft hasn’t allowed Dispatch to put files in this account’s OneDrive.': 'Microsoft hat Dispatch nicht erlaubt, Dateien im OneDrive dieses Kontos abzulegen.',
  'Only Google and Microsoft accounts can share files as links.': 'Nur Google- und Microsoft-Konten können Dateien als Links teilen.',
  'Dispatch may not read this account’s calendars yet. Sign in again to allow it.': 'Dispatch darf die Kalender dieses Kontos noch nicht lesen. Melde dich noch einmal an, um es zu erlauben.',
  'Dispatch may not see this account’s tasks yet. Sign in again to allow it.': 'Dispatch darf die Aufgaben dieses Kontos noch nicht sehen. Melde dich noch einmal an, um es zu erlauben.',
  'Dispatch may not read this account’s calendars yet. Sign in again to allow it; at work or school, your organisation’s admin may have to approve it first.':
    'Dispatch darf die Kalender dieses Kontos noch nicht lesen. Melde dich noch einmal an, um es zu erlauben; bei der Arbeit oder an der Hochschule muss es vielleicht erst der Admin deiner Organisation genehmigen.',
  'Dispatch may not see this account’s tasks yet. Sign in again to allow it; at work or school, your organisation’s admin may have to approve it first.':
    'Dispatch darf die Aufgaben dieses Kontos noch nicht sehen. Melde dich noch einmal an, um es zu erlauben; bei der Arbeit oder an der Hochschule muss es vielleicht erst der Admin deiner Organisation genehmigen.',
  'Google hasn’t allowed Dispatch to add to this account’s contacts.': 'Google hat Dispatch nicht erlaubt, Kontakte dieses Kontos hinzuzufügen.',
  'Microsoft hasn’t allowed Dispatch to add to this account’s contacts.': 'Microsoft hat Dispatch nicht erlaubt, Kontakte dieses Kontos hinzuzufügen.',
  'Microsoft hasn’t allowed Dispatch to send from this account. Its settings in Dispatch ask again.':
    'Microsoft hat Dispatch nicht erlaubt, von diesem Konto zu senden. Seine Einstellungen in Dispatch fragen noch einmal.',
  'Microsoft won’t send from that address: your mailbox has no Send As rights to it. An Exchange admin can grant them.':
    'Microsoft sendet nicht von dieser Adresse: Dein Postfach hat keine „Senden als“-Rechte dafür. Ein Exchange-Admin kann sie erteilen.',
  // booking.js
  'Booking isn’t set up on the server yet.': 'Buchen ist auf dem Server noch nicht eingerichtet.',
  'That isn’t a length a meeting can have.': 'So lang kann ein Termin nicht sein.',
  // calendars.js, events.js, invite.js: calendars, events and invitations.
  'That calendar no longer exists.': 'Diesen Kalender gibt es nicht mehr.',
  'You already follow {name}.': 'Du folgst {name} schon.',
  'You already follow that calendar.': 'Du folgst diesem Kalender schon.',
  'There is no calendar at {host}.': 'Unter {host} gibt es keinen Kalender.',
  '{host} no longer sends a calendar.': '{host} sendet keinen Kalender mehr.',
  'Calendars come from https, http and webcal addresses only.': 'Kalender kommen nur von https-, http- und webcal-Adressen.',
  'The calendar is too large.': 'Der Kalender ist zu groß.',
  'Only its organizer can change this event. You can answer it, or copy it into your own calendar.':
    'Nur sein Organisator kann dieses Ereignis ändern. Du kannst darauf antworten oder es in deinen eigenen Kalender kopieren.',
  'Only its organizer can delete this event. Answer No to decline it.': 'Nur sein Organisator kann dieses Ereignis löschen. Antworte mit Nein, um abzusagen.',
  'That is not an answer.': 'Das ist keine Antwort.',
  'That invitation cannot be answered from its calendar.': 'Diese Einladung kann aus ihrem Kalender nicht beantwortet werden.',
  'That event can no longer be read.': 'Dieses Ereignis kann nicht mehr gelesen werden.',
  'That is not a time an event can have.': 'Diese Zeit kann ein Ereignis nicht haben.',
  'An event cannot end before it starts.': 'Ein Ereignis kann nicht enden, bevor es beginnt.',
  'There is no invitation to answer.': 'Es gibt keine Einladung zu beantworten.',
  'There is no event to invite to.': 'Es gibt kein Ereignis, zu dem eingeladen werden kann.',
  // feeds.js and rss.js
  'The feeds were saved by a newer Dispatch.': 'Die Feeds wurden von einem neueren Dispatch gesichert.',
  'A feed needs a name.': 'Ein Feed braucht einen Namen.',
  'There is already a folder named {name}.': 'Es gibt schon einen Ordner namens {name}.',
  'There is no folder named {name}.': 'Es gibt keinen Ordner namens {name}.',
  'Feeds come from http and https addresses only.': 'Feeds kommen nur von http- und https-Adressen.',
  'There is no feed at {host}.': 'Unter {host} gibt es keinen Feed.',
  'The feed is too large.': 'Der Feed ist zu groß.',
  '{host} no longer sends a feed.': '{host} sendet keinen Feed mehr.',
  'This item is gone.': 'Dieser Beitrag ist weg.',
  'Feeds have no such flag.': 'Feeds haben keine solche Markierung.',
  'Feed items can only be marked read or deleted.': 'Beiträge von Feeds können nur als gelesen markiert oder gelöscht werden.',
  'That is not an OPML file.': 'Das ist keine OPML-Datei.',
  // identities.js, keychain.js, keys.js, pgp.js, smime.js, send.js: signing and encrypting.
  '{address} is not an address {account} can send from.': '{address} ist keine Adresse, von der {account} senden kann.',
  'Could not ask the Keychain: {error}': 'Der Schlüsselbund konnte nicht gefragt werden: {error}',
  'The Keychain took too long to answer.': 'Der Schlüsselbund hat zu lange nicht geantwortet.',
  'The Keychain gave no answer.': 'Der Schlüsselbund hat keine Antwort gegeben.',
  'The Keychain refused.': 'Der Schlüsselbund hat abgelehnt.',
  '{list} and {last}': '{list} und {last}',
  'There is no certificate or PGP key to encrypt with.': 'Es gibt kein Zertifikat und keinen PGP-Schlüssel zum Verschlüsseln.',
  'Dispatch has no certificate or PGP key for {people}: it keeps the ones their mail comes with, and can look for theirs.':
    'Dispatch hat kein Zertifikat und keinen PGP-Schlüssel für {people}: Es behält die, mit denen ihre E-Mails kommen, und kann nach ihren suchen.',
  'Dispatch has no PGP key for {people}: it keeps the ones their mail comes with, and can look for theirs.':
    'Dispatch hat keinen PGP-Schlüssel für {people}: Es behält die, mit denen ihre E-Mails kommen, und kann nach ihren suchen.',
  'Dispatch has no certificate for {people}: it keeps the one signed mail from them comes with.':
    'Dispatch hat kein Zertifikat für {people}: Es behält das, mit dem signierte E-Mails von ihnen kommen.',
  'It can’t be encrypted the same way to everyone: {people} have only a PGP key.': 'Sie kann nicht für alle gleich verschlüsselt werden: {people} haben nur einen PGP-Schlüssel.',
  'It can’t be encrypted the same way to everyone: {people} has only a PGP key.': 'Sie kann nicht für alle gleich verschlüsselt werden: {people} hat nur einen PGP-Schlüssel.',
  'It can’t be encrypted the same way to everyone: {people} have only a certificate.': 'Sie kann nicht für alle gleich verschlüsselt werden: {people} haben nur ein Zertifikat.',
  'It can’t be encrypted the same way to everyone: {people} has only a certificate.': 'Sie kann nicht für alle gleich verschlüsselt werden: {people} hat nur ein Zertifikat.',
  'The PGP key for {address} {problem}.': 'Der PGP-Schlüssel für {address} {problem}.',
  'The certificate for {address} {problem}.': 'Das Zertifikat für {address} {problem}.',
  'That certificate {problem}.': 'Dieses Zertifikat {problem}.',
  'has expired': 'ist abgelaufen',
  'was revoked': 'wurde widerrufen',
  'can’t be encrypted to': 'taugt nicht zum Verschlüsseln',
  'can’t be read': 'kann nicht gelesen werden',
  'expired on {day}': 'ist am {day} abgelaufen',
  'isn’t valid yet': 'ist noch nicht gültig',
  'has a kind of key Dispatch can’t encrypt to yet': 'hat eine Art Schlüssel, für die Dispatch noch nicht verschlüsseln kann',
  'isn’t for mail': 'ist nicht für E-Mail',
  'isn’t for an email address': 'ist für keine E-Mail-Adresse',
  'This is a public key: it can’t sign or open mail. Export the secret key from your other app.':
    'Das ist ein öffentlicher Schlüssel: Er kann E-Mails weder signieren noch öffnen. Exportiere den geheimen Schlüssel aus deiner anderen App.',
  'This isn’t a PGP secret key Dispatch can read.': 'Das ist kein geheimer PGP-Schlüssel, den Dispatch lesen kann.',
  'That passphrase doesn’t unlock this key.': 'Diese Passphrase entsperrt diesen Schlüssel nicht.',
  'It was signed with a PGP key Dispatch doesn’t have for {from}.': 'Sie wurde mit einem PGP-Schlüssel signiert, den Dispatch für {from} nicht hat.',
  'It was signed with a PGP key Dispatch doesn’t have.': 'Sie wurde mit einem PGP-Schlüssel signiert, den Dispatch nicht hat.',
  'Its key had expired when it was signed.': 'Ihr Schlüssel war beim Signieren schon abgelaufen.',
  'Its key has been revoked.': 'Ihr Schlüssel wurde widerrufen.',
  'It was encrypted with PGP, for a key Dispatch doesn’t have: add yours in Settings → Advanced.':
    'Sie wurde mit PGP verschlüsselt, für einen Schlüssel, den Dispatch nicht hat: Füg deinen unter Einstellungen → Erweitert hinzu.',
  'It was encrypted for a PGP key that isn’t in Dispatch.': 'Sie wurde für einen PGP-Schlüssel verschlüsselt, der nicht in Dispatch ist.',
  'It was signed with a certificate that isn’t in the message.': 'Sie wurde mit einem Zertifikat signiert, das nicht in der E-Mail ist.',
  'Its certificate had expired, on {day}.': 'Ihr Zertifikat war abgelaufen, am {day}.',
  'Its certificate wasn’t valid yet when it was signed.': 'Ihr Zertifikat war beim Signieren noch nicht gültig.',
  'It was signed by {signer}, not by {from}.': 'Sie wurde von {signer} signiert, nicht von {from}.',
  'It was signed by someone else, not by {from}.': 'Sie wurde von jemand anderem signiert, nicht von {from}.',
  'Its certificate isn’t from an authority this Mac trusts.': 'Ihr Zertifikat stammt von keiner Stelle, der dieser Mac vertraut.',
  'It is encrypted in a way Dispatch can’t open yet.': 'Sie ist auf eine Art verschlüsselt, die Dispatch noch nicht öffnen kann.',
  'It was encrypted for a certificate that isn’t in Dispatch.': 'Sie wurde für ein Zertifikat verschlüsselt, das nicht in Dispatch ist.',
  'It was encrypted for a certificate, which Dispatch doesn’t have: add yours in Settings → Advanced.':
    'Sie wurde für ein Zertifikat verschlüsselt, das Dispatch nicht hat: Füg deines unter Einstellungen → Erweitert hinzu.',
  'That password doesn’t open this file.': 'Dieses Passwort öffnet diese Datei nicht.',
  'This isn’t a certificate file Dispatch can read.': 'Das ist keine Zertifikatsdatei, die Dispatch lesen kann.',
  'This file has a certificate but not its private key.': 'Diese Datei hat ein Zertifikat, aber nicht seinen privaten Schlüssel.',
  'This file’s private key doesn’t belong to any certificate in it.': 'Der private Schlüssel dieser Datei gehört zu keinem Zertifikat darin.',
  '{account} has no certificate or PGP key, which encrypted mail needs so you can read it later. Add one in Settings → Advanced, or send it unencrypted.':
    '{account} hat kein Zertifikat und keinen PGP-Schlüssel, die verschlüsselte E-Mails brauchen, damit du sie später lesen kannst. Füg eines unter Einstellungen → Erweitert hinzu oder sende sie unverschlüsselt.',
  'It can’t be encrypted. {problem} Send it unencrypted, or without them.': 'Sie kann nicht verschlüsselt werden. {problem} Sende sie unverschlüsselt oder ohne sie.',
  '{account} has no PGP key to sign with. Add one in Settings → Advanced, or send it unsigned.':
    '{account} hat keinen PGP-Schlüssel zum Signieren. Füg einen unter Einstellungen → Erweitert hinzu oder sende sie unsigniert.',
  '{account} has no certificate to sign with. Add one in Settings → Advanced, or send it unsigned.':
    '{account} hat kein Zertifikat zum Signieren. Füg eines unter Einstellungen → Erweitert hinzu oder sende sie unsigniert.',
  '{account} has no certificate or PGP key to sign with. Add one in Settings → Advanced, or send it unsigned.':
    '{account} hat kein Zertifikat und keinen PGP-Schlüssel zum Signieren. Füg eines unter Einstellungen → Erweitert hinzu oder sende sie unsigniert.',
  'The PGP key is for {addresses}, so it can’t sign mail from {address}. Send it unsigned.':
    'Der PGP-Schlüssel ist für {addresses}, darum kann er keine E-Mails von {address} signieren. Sende sie unsigniert.',
  'The certificate is for {addresses}, so it can’t sign mail from {address}. Send it unsigned.':
    'Das Zertifikat ist für {addresses}, darum kann es keine E-Mails von {address} signieren. Sende sie unsigniert.',
  'Add at least one recipient.': 'Füg mindestens einen Empfänger hinzu.',
  // index.js: the window's own requests, and signing in, in a tab of the browser.
  'An IMAP account’s tasks show with its calendars.': 'Die Aufgaben eines IMAP-Kontos stehen bei seinen Kalendern.',
  'You are signed in': 'Du bist angemeldet',
  'Not everything Dispatch asked for was allowed. The account’s settings in Dispatch list what is missing, and ask for it again:':
    'Nicht alles, worum Dispatch gebeten hat, wurde erlaubt. Die Einstellungen des Kontos in Dispatch zeigen, was fehlt, und fragen noch einmal danach:',
  'Close this tab and go back to Dispatch.': 'Schließ diesen Tab und geh zurück zu Dispatch.',
  'Not signed in': 'Nicht angemeldet',
  'Not authorised.': 'Nicht berechtigt.',
  'This certificate isn’t for an email address, so it can’t sign mail.': 'Dieses Zertifikat ist für keine E-Mail-Adresse, darum kann es keine E-Mails signieren.',
  'This key isn’t for an email address, so it can’t sign mail.': 'Dieser Schlüssel ist für keine E-Mail-Adresse, darum kann er keine E-Mails signieren.',
  'Only Trash can be cleared.': 'Nur der Papierkorb kann geleert werden.',
  'What you did offline in {account} waits to be done first. Clear Trash once it is.':
    'Was du offline in {account} getan hast, muss erst erledigt werden. Leere den Papierkorb, sobald es so weit ist.',
  'There is no invitation to answer here.': 'Hier gibt es keine Einladung zu beantworten.',
  'Answered, but the answer could not be saved to Sent ({error}).': 'Beantwortet, aber die Antwort konnte nicht in „Gesendet“ gesichert werden ({error}).',
  'This message asks for no read receipt.': 'Diese E-Mail bittet um keine Lesebestätigung.',
  'That draft is in Drafts by now.': 'Dieser Entwurf ist inzwischen in „Entwürfe“.',
  'That can’t be undone.': 'Das kann nicht widerrufen werden.',
  'That template no longer exists.': 'Diese Vorlage gibt es nicht mehr.',
  'Drafts open in windows of their own only in the app.': 'Entwürfe öffnen sich nur in der App in eigenen Fenstern.',
  'New windows open only in the app.': 'Neue Fenster öffnen sich nur in der App.',
  'This draft is no longer open here.': 'Dieser Entwurf ist hier nicht mehr offen.',
  'That message has been sent already.': 'Diese E-Mail wurde schon gesendet.',
  'That is done already.': 'Das ist schon erledigt.',
  'That reminder has gone already.': 'Diese Erinnerung ist schon weg.',
  'An account comes with its address, kind and secret.': 'Ein Konto kommt mit seiner Adresse, seiner Art und seinem Geheimnis.',
  'That has gone already, or is being sent.': 'Das ist schon weg oder wird gerade gesendet.',
  'That calendar can’t be booked into from here.': 'In diesen Kalender kann von hier aus nicht gebucht werden.',
  'This booking has been cancelled already, or is over.': 'Diese Buchung wurde schon abgesagt oder ist vorbei.',
  'Dispatch has no account named {name}.': 'Dispatch hat kein Konto namens {name}.',
  'Say what to search for.': 'Sag, wonach gesucht werden soll.',
  'Apple’s Reminders show only on a Mac.': 'Apples Erinnerungen gibt es nur auf einem Mac.',
  'Dispatch may not see your Reminders. Allow it in System Settings → Privacy & Security → Reminders.':
    'Dispatch darf deine Erinnerungen nicht sehen. Erlaube es in den Systemeinstellungen → Datenschutz & Sicherheit → Erinnerungen.',
  'There is nothing to make again.': 'Es gibt nichts, was neu angelegt werden kann.',
  'That is not a span of time.': 'Das ist keine Zeitspanne.',
  'Only the app can open mail links.': 'Nur die App kann Mail-Links öffnen.',
  'Only the app can open at login.': 'Nur die App kann sich beim Anmelden öffnen.',
  'Only the app updates itself.': 'Nur die App aktualisiert sich selbst.',
  'Only the app opens pages behind it.': 'Nur die App öffnet Seiten hinter sich.',
  'Only web pages open in the browser.': 'Nur Webseiten öffnen sich im Browser.',
  'Quick Look is only in the app on a Mac.': 'Übersicht gibt es nur in der App auf einem Mac.',
  'Saving all attachments at once is only in the app.': 'Alle Anhänge auf einmal sichern geht nur in der App.',
  'This message has no attachments.': 'Diese E-Mail hat keine Anhänge.',
  'Printing is only in the app.': 'Drucken geht nur in der App.',
  'Saving as PDF is only in the app.': 'Als PDF sichern geht nur in der App.',
  'There is no conversation to summarize.': 'Es gibt keine Konversation zum Zusammenfassen.',
  'There is no message to translate.': 'Es gibt keine E-Mail zum Übersetzen.',
  'This message has no text to translate.': 'Diese E-Mail hat keinen Text zum Übersetzen.',
  'There is no conversation to find tasks in.': 'Es gibt keine Konversation, in der Aufgaben zu finden wären.',
  'Ask something.': 'Frag etwas.',
  'Dictation has stopped.': 'Das Diktieren wurde beendet.',
  'The server can’t be reached.': 'Der Server ist nicht erreichbar.',
  'Something went wrong.': 'Etwas ist schiefgegangen.',
  'Sent, but its copy could not be saved to Sent ({error}).': 'Gesendet, aber die Kopie konnte nicht in „Gesendet“ gesichert werden ({error}).',
  'That certificate isn’t in the Keychain any more.': 'Dieses Zertifikat ist nicht mehr im Schlüsselbund.',
  // kept.js
  'A kept draft needs an ID.': 'Ein aufbewahrter Entwurf braucht eine ID.',
  // mail.js, mailbox.js, mailfiles.js, outbox.js, sieve.js, sources.js, sync.js: mail, its folders, filters and auto-reply.
  '{host} has too many connections open for {account} just now, from Dispatch and the other apps and devices that read it. Try again in a few minutes.':
    '{host} hat gerade zu viele Verbindungen für {account} offen, von Dispatch und den anderen Apps und Geräten, die es lesen. Versuch es in ein paar Minuten noch einmal.',
  '{host} has a passing problem and didn’t send this message. Try again in a few minutes.':
    '{host} hat ein vorübergehendes Problem und hat diese E-Mail nicht gesendet. Versuch es in ein paar Minuten noch einmal.',
  '{host} broke off the connection before it sent this message. Try again in a moment.':
    '{host} hat die Verbindung abgebrochen, bevor die E-Mail gesendet war. Versuch es gleich noch einmal.',
  '{host} wouldn’t send this message: “{said}.”': '{host} wollte diese E-Mail nicht senden: „{said}.“',
  Inbox: 'Posteingang',
  Archive: 'Archiv',
  Trash: 'Papierkorb',
  Spam: 'Spam',
  Sent: 'Gesendet',
  Drafts: 'Entwürfe',
  'All Mail': 'Alle Nachrichten',
  '{account} has no {folder} folder.': '{account} hat keinen Ordner „{folder}“.',
  '{account} would not let Dispatch make a Snoozed folder.': '{account} hat Dispatch keinen Ordner für Zurückgestelltes anlegen lassen.',
  'A folder’s name can’t have “{delimiter}” in it.': 'Der Name eines Ordners kann kein „{delimiter}“ enthalten.',
  '{account} has no folder “{folder}”.': '{account} hat keinen Ordner „{folder}“.',
  '{folder} is one of the folders mail goes to by itself, so it stays as it is.': '{folder} ist einer der Ordner, in die E-Mails von selbst kommen, darum bleibt er, wie er ist.',
  'Folders can’t go in the inbox here.': 'Ordner können hier nicht in den Posteingang.',
  'Folders can’t go in {folder}.': 'Ordner können nicht in {folder}.',
  'There is a folder “{folder}” already.': 'Es gibt schon einen Ordner „{folder}“.',
  'A folder can’t go inside itself.': 'Ein Ordner kann nicht in sich selbst.',
  '{account}’s server won’t delete {folder}: it holds folders the server doesn’t show.':
    'Der Server von {account} löscht {folder} nicht: Darin liegen Ordner, die der Server nicht zeigt.',
  'The server did not take it.': 'Der Server hat sie nicht angenommen.',
  '{n} messages were imported before {account} could no longer be reached.': '{n} E-Mails wurden importiert, bevor {account} nicht mehr erreichbar war.',
  '{account} has folders, not labels.': '{account} hat Ordner, keine Labels.',
  '{account} has no All Mail.': '{account} hat kein „Alle Nachrichten“.',
  'The server would not move the messages.': 'Der Server wollte die E-Mails nicht bewegen.',
  'The server would not delete the messages.': 'Der Server wollte die E-Mails nicht löschen.',
  'The server would not search the folder.': 'Der Server wollte den Ordner nicht durchsuchen.',
  '{account}’s host has no auto-reply Dispatch can set; its website may have one.':
    'Der Anbieter von {account} hat keine automatische Antwort, die Dispatch einstellen kann; seine Website hat vielleicht eine.',
  'Write what the auto-reply says.': 'Schreib, was die automatische Antwort sagt.',
  'The auto-reply ends before it starts.': 'Die automatische Antwort endet, bevor sie beginnt.',
  '“{address}” is no address.': '„{address}“ ist keine Adresse.',
  'Say which mail the filter is for.': 'Sag, für welche E-Mails der Filter ist.',
  'Say what the filter does with that mail.': 'Sag, was der Filter mit diesen E-Mails macht.',
  'A filter moves mail to a folder of your own, Archive or Trash.': 'Ein Filter bewegt E-Mails in einen eigenen Ordner, ins Archiv oder in den Papierkorb.',
  'Gmail has no label “{label}”.': 'Gmail hat kein Label „{label}“.',
  'Outlook has no folder “{folder}”.': 'Outlook hat keinen Ordner „{folder}“.',
  'Outlook has no Archive folder.': 'Outlook hat keinen Ordner „Archiv“.',
  'There is no Trash folder to move mail to.': 'Es gibt keinen Papierkorb, in den E-Mails bewegt werden können.',
  'There is no Archive folder to move mail to.': 'Es gibt kein Archiv, in das E-Mails bewegt werden können.',
  'The mail server’s Sieve lacks {extensions}.': 'Dem Sieve des Mailservers fehlt {extensions}.',
  'That is not one of the colors a folder can have.': 'Das ist keine der Farben, die ein Ordner haben kann.',
  'Only labels of your own have colors in Gmail.': 'In Gmail haben nur eigene Labels Farben.',
  'This isn’t a file of mail: Dispatch imports .eml, .emlx, mbox, .pst and .olm files.':
    'Das ist keine Datei mit E-Mails: Dispatch importiert .eml-, .emlx-, mbox-, .pst- und .olm-Dateien.',
  '“{folder}” was made anew on the server since, so its messages are no longer the ones you chose':
    '„{folder}“ wurde seitdem auf dem Server neu angelegt, darum sind die E-Mails darin nicht mehr die, die du gewählt hast',
  '{host} offers no TLS for Sieve.': '{host} bietet für Sieve kein TLS an.',
  'The Sieve server stopped answering.': 'Der Sieve-Server antwortet nicht mehr.',
  'The Sieve server closed the connection.': 'Der Sieve-Server hat die Verbindung geschlossen.',
  'The Sieve server answered {status}.': 'Der Sieve-Server hat mit {status} geantwortet.',
  'The Sieve server did not answer.': 'Der Sieve-Server hat nicht geantwortet.',
  '{account} can’t be reached.': '{account} ist nicht erreichbar.',
  // no-electron.js: a Dispatch server, as the Docker image runs it.
  'A password was sealed elsewhere, as on a Mac, and doesn’t open here: add the account again.':
    'Ein Passwort wurde anderswo versiegelt, etwa auf einem Mac, und öffnet sich hier nicht: Füg das Konto noch einmal hinzu.',
  // oauth.js: signing in with Google or Microsoft.
  '{provider} sign-in is not set up yet; the README says how.': 'Die Anmeldung bei {provider} ist noch nicht eingerichtet; die README sagt, wie.',
  'This sign-in has expired. Start it again in Dispatch.': 'Diese Anmeldung ist abgelaufen. Starte sie in Dispatch noch einmal.',
  '{provider} hasn’t allowed it. At work or school, your organisation’s admin may have to approve it first.':
    '{provider} hat es nicht erlaubt. Bei der Arbeit oder an der Hochschule muss es vielleicht erst der Admin deiner Organisation genehmigen.',
  '{provider} hasn’t given Dispatch access. If you asked your admin to approve Dispatch, sign in again once you get the email saying it’s approved.':
    '{provider} hat Dispatch keinen Zugriff gegeben. Wenn du deinen Admin gebeten hast, Dispatch zu genehmigen, melde dich noch einmal an, sobald die E-Mail kommt, dass es genehmigt ist.',
  'Google hasn’t given Dispatch access to your mail, which it needs. Sign in again and allow Dispatch to read, compose and send your email.':
    'Google hat Dispatch keinen Zugriff auf deine E-Mails gegeben, den es braucht. Melde dich noch einmal an und erlaube Dispatch, deine E-Mails zu lesen, zu verfassen und zu senden.',
  'The sign-in was refused.': 'Die Anmeldung wurde abgelehnt.',
  // reminders.js and spotlight.js: the helpers that ask macOS.
  'Could not ask Reminders: {error}': 'Erinnerungen konnten nicht gefragt werden: {error}',
  'Reminders took too long to answer.': 'Erinnerungen haben zu lange nicht geantwortet.',
  'Reminders gave no answer.': 'Erinnerungen haben keine Antwort gegeben.',
  'Reminders refused.': 'Erinnerungen haben abgelehnt.',
  'Could not reach Spotlight: {error}': 'Spotlight war nicht erreichbar: {error}',
  'Spotlight took too long to answer.': 'Spotlight hat zu lange nicht geantwortet.',
  'Spotlight gave no answer.': 'Spotlight hat keine Antwort gegeben.',
  'Spotlight refused.': 'Spotlight hat abgelehnt.',
  // save-contact.js
  'That isn’t an address to save.': 'Das ist keine Adresse, die gesichert werden kann.',
  'Only Google and Microsoft accounts have contacts Dispatch can add to.': 'Nur Google- und Microsoft-Konten haben Kontakte, zu denen Dispatch hinzufügen kann.',
  '{name} is among your contacts already.': '{name} ist schon unter deinen Kontakten.',
  // settings-file.js
  'This isn’t a settings file Dispatch exported.': 'Das ist keine Einstellungsdatei, die Dispatch exportiert hat.',
  'This file is from a newer Dispatch. Update Dispatch to import it.': 'Diese Datei stammt von einem neueren Dispatch. Aktualisiere Dispatch, um sie zu importieren.',
  // tasks.js and todos.js
  'That list no longer exists.': 'Diese Liste gibt es nicht mehr.',
  '{list} is named where it is kept.': '{list} wird dort benannt, wo sie geführt wird.',
  '{list} is deleted where it is kept.': '{list} wird dort gelöscht, wo sie geführt wird.',
  'Give the list a name.': 'Gib der Liste einen Namen.',
  'That is not a color.': 'Das ist keine Farbe.',
  'There is nothing to put in order.': 'Es gibt nichts zu ordnen.',
  'That task is no longer there.': 'Diese Aufgabe ist nicht mehr da.',
  'That is not a day or a time.': 'Das ist kein Tag und keine Uhrzeit.',
  'That is not a time to remind at.': 'Das ist keine Zeit für eine Erinnerung.',
  'That is not a way to repeat.': 'So kann nicht wiederholt werden.',
  'That task was changed elsewhere meanwhile. Try again now that it has been fetched.':
    'Diese Aufgabe wurde inzwischen anderswo geändert. Versuch es noch einmal, jetzt wo sie abgerufen ist.',
  'Give the task a name.': 'Gib der Aufgabe einen Namen.',
  'A step can’t have steps of its own.': 'Ein Schritt kann keine eigenen Schritte haben.',
  'A task can only be a step of a task in its own list.': 'Eine Aufgabe kann nur Schritt einer Aufgabe in ihrer eigenen Liste sein.',
  'A task with steps can’t be a step itself.': 'Eine Aufgabe mit Schritten kann nicht selbst ein Schritt sein.',
  'A step can’t have files.': 'Ein Schritt kann keine Dateien haben.',
  '{list} keeps no files.': '{list} führt keine Dateien.',
  'That file could not be read.': 'Diese Datei konnte nicht gelesen werden.',
  '{file} is too large for {list}, which takes files up to {size}.': '{file} ist zu groß für {list}, die Dateien bis {size} nimmt.',
  '{list} can’t be reached now. Its files change once it can.': '{list} ist gerade nicht erreichbar. Ihre Dateien ändern sich, sobald sie es ist.',
  'A step moves with its task.': 'Ein Schritt zieht mit seiner Aufgabe um.',
  '{list} keeps no files, and this task has some.': '{list} führt keine Dateien, und diese Aufgabe hat welche.',
  'its list is gone': 'ihre Liste ist weg',
  '{name} cannot be changed from Dispatch': '{name} kann in Dispatch nicht geändert werden',
  'the task it is a step of is not there': 'die Aufgabe, deren Schritt sie ist, ist nicht da',
  'it is no longer there': 'sie ist nicht mehr da',
  'That task is no longer in its list.': 'Diese Aufgabe ist nicht mehr in ihrer Liste.',
  // templates.js
  'A template needs a name.': 'Eine Vorlage braucht einen Namen.',
  'There is a template called ;{name} already.': 'Es gibt schon eine Vorlage namens ;{name}.',
  // unsubscribe.js
  'Its unsubscribe link points into your own network, so Dispatch did not follow it.': 'Ihr Abmeldelink zeigt in dein eigenes Netzwerk, darum ist Dispatch ihm nicht gefolgt.',
  'The sender refused the unsubscribe ({status}).': 'Der Absender hat die Abmeldung abgelehnt ({status}).',
  'The sender did not answer the unsubscribe.': 'Der Absender hat auf die Abmeldung nicht geantwortet.',
  // voice.js and whisper.js: dictation.
  'Speech recognition couldn’t start: {error}': 'Die Spracherkennung konnte nicht starten: {error}',
  'Dictation stopped.': 'Das Diktieren wurde beendet.',
  'Dispatch doesn’t know that speech provider.': 'Dispatch kennt diesen Sprachanbieter nicht.',
  'There is nothing to download for that.': 'Dafür gibt es nichts zu laden.',
  'Dictation is off. Settings → Writing turns it on.': 'Diktieren ist aus. Einstellungen → Schreiben schaltet es ein.',
  'Pick how Dispatch hears you first.': 'Wähl zuerst, wie Dispatch dich hört.',
  'The speech model isn’t downloaded yet.': 'Das Sprachmodell ist noch nicht geladen.',
  'Whisper doesn’t come with this copy of Dispatch.': 'Whisper ist bei dieser Kopie von Dispatch nicht dabei.',
  English: 'Englisch',
  German: 'Deutsch',
  'macOS can’t hear {language} on this Mac.': 'macOS kann auf diesem Mac kein {language} hören.',
  '{language} needs a download in System Settings → Keyboard → Dictation.': '{language} muss in den Systemeinstellungen → Tastatur → Diktat geladen werden.',
  '{language} needs a download, once, before this Mac can hear it.': '{language} muss einmal geladen werden, bevor dieser Mac es hören kann.',
  'The speech model can’t be downloaded. Is this computer online?': 'Das Sprachmodell kann nicht geladen werden. Ist dieser Computer online?',
  'The speech model can’t be downloaded: {name} answered {status}.': 'Das Sprachmodell kann nicht geladen werden: {name} hat mit {status} geantwortet.',
  'The speech model came changed on the way, and was not kept. Try again.': 'Das Sprachmodell kam unterwegs verändert an und wurde nicht behalten. Versuch es noch einmal.',
  'Whisper stopped ({code}).': 'Whisper wurde beendet ({code}).',
  'Whisper couldn’t start: {error}': 'Whisper konnte nicht starten: {error}',
  'Whisper took too long to start.': 'Whisper hat zu lange zum Starten gebraucht.',
}

const TABLES = { en: {}, de: GERMAN }
let current = 'en'

/** The language of the first of `preferred` (BCP 47 tags, the system's first) that Dispatch has; English otherwise. */
export function systemLanguage(preferred = []) {
  for (const tag of preferred) {
    const base = tag?.toLowerCase().split('-')[0]
    if (base === 'en' || base === 'de') return base
  }
  return 'en'
}

/** Speaks `language`, 'en' or 'de', or the system's, by `preferred`, for 'system' or nothing; returns the one it speaks. */
export function setLanguage(language, preferred = []) {
  current = language === 'en' || language === 'de' ? language : systemLanguage(preferred)
  return current
}

export const language = () => current

/** `text` in the language spoken, with `{name}` filled from `vars`. */
export function t(text, vars) {
  const said = TABLES[current][text] ?? text
  return vars ? said.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole)) : said
}

/** Marks a constant's English as text to say with `t` where it is used; it stays as it is. */
export const phrase = (text) => text

/** `one` or `other` as `n` asks, in the language spoken, with `{n}` filled in. */
export const tn = (n, one, other, vars) => t(n === 1 ? one : other, { n, ...vars })
