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
