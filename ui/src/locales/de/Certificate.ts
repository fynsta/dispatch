export default {
  'from {issuer}, expired {date}': 'von {issuer}, abgelaufen am {date}',
  'expired {date}': 'abgelaufen am {date}',
  'from {issuer}, until {date}': 'von {issuer}, gültig bis {date}',
  'until {date}': 'gültig bis {date}',
  'It isn’t for {email}, so only mail from {addresses} can be signed with it.':
    'Es gilt nicht für {email}, daher kann damit nur E-Mail von {addresses} signiert werden.',
  'Sign new mail with it': 'Neue E-Mails damit signieren',
  'The composer can send each message signed or not, with ⌘⇧S. Mail encrypted to this certificate opens in Dispatch.':
    'Beim Schreiben kannst du jede Nachricht mit ⌘⇧S signiert oder unsigniert senden. Mit diesem Zertifikat verschlüsselte E-Mails öffnen sich in Dispatch.',
  'Remove certificate': 'Zertifikat entfernen',
  'Password for {file}': 'Passwort für {file}',
  'Add certificate': 'Zertifikat hinzufügen',
  Cancel: 'Abbrechen',
  'A certificate signs your mail, so people can tell it is yours, and opens mail encrypted to you. Your school or company may give you one; Keychain Access exports it as a .p12 file.':
    'Ein Zertifikat signiert deine E-Mails, damit andere sehen, dass sie von dir sind, und öffnet an dich verschlüsselte E-Mails. Deine Hochschule oder Firma stellt dir vielleicht eines aus; die Schlüsselbundverwaltung exportiert es als .p12-Datei.',
  'Add certificate…': 'Zertifikat hinzufügen …',
  'Certificate file': 'Zertifikatsdatei',
  'A certificate signs your mail, so people can tell it is yours, and opens mail encrypted to you. Your school or company may give you one, as a .p12 file.':
    'Ein Zertifikat signiert deine E-Mails, damit andere sehen, dass sie von dir sind, und öffnet an dich verschlüsselte E-Mails. Deine Hochschule oder Firma stellt dir vielleicht eines aus, als .p12-Datei.',
  'Its key stays in your Keychain: macOS asks you once whether Dispatch may use it, and Always Allow stops it.':
    'Der Schlüssel bleibt in deinem Schlüsselbund: macOS fragt dich einmal, ob Dispatch ihn nutzen darf, und „Immer erlauben“ beendet das.',
  'Or use one from your Keychain, where Mail finds them too:': 'Oder nimm eines aus deinem Schlüsselbund, wo auch Mail sie findet:',
  Use: 'Verwenden',
} satisfies Record<string, string>
