/*
 * The words the app shows outside its window, in the menu bar, notifications and the windows' titles, in the language
 * Settings → General picks, or the system's. As in the UI (ui/src/i18n.ts), text is written in English where it is used,
 * `t('Reply')`, and that English is the key the German table looks it up by; text left out of it shows in English.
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
  Zoom: 'Zoomen',
  'Bring All to Front': 'Alle nach vorne bringen',
  // main.js: windows of their own.
  'New Window': 'Neues Fenster',
  'Open in New Window': 'In neuem Fenster öffnen',
  'Calendar in New Window': 'Kalender in neuem Fenster',
  'Tasks in New Window': 'Aufgaben in neuem Fenster',
  'People in New Window': 'Personen in neuem Fenster',
  Help: 'Hilfe',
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

/** `one` or `other` as `n` asks, in the language spoken, with `{n}` filled in. */
export const tn = (n, one, other, vars) => t(n === 1 ? one : other, { n, ...vars })
