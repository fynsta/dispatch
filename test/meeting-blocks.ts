export const line = '_'.repeat(80)

export const teams = [
  line,
  'Microsoft Teams meeting',
  '[Join the meeting now](https://teams.microsoft.com/l/meetup-join/19%3ameeting)',
  'Meeting ID: 312 456 789 012',
  'Passcode: Ab3Cd4',
  'Dial in by phone',
  '+1 323-555-0100,,123456789# United States, Los Angeles',
  '[Find a local number](https://dialin.teams.microsoft.com/x)',
  'Phone conference ID: 123 456 789#',
  line,
].join('\n')

export const teamsDe = teams
  .replace('Microsoft Teams meeting', 'Microsoft Teams-Besprechung')
  .replace('Join the meeting now', 'Jetzt an der Besprechung teilnehmen')
  .replace('Meeting ID', 'Besprechungs-ID')
  .replace('Passcode', 'Kennung')
  .replace('Dial in by phone', 'Telefonische Einwahl')
  .replace('Find a local number', 'Lokale Nummer suchen')
  .replace('Phone conference ID', 'Konferenz-ID für Telefon')

export const meet = [
  '-::~:~::~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~::~:~::-',
  'Join with Google Meet: https://meet.google.com/abc-defg-hij',
  'Or dial: (US) +1 224-555-0137 PIN: 123456789#',
  'More phone numbers: https://tel.meet/abc-defg-hij?pin=123456789',
  '',
  'Please do not edit this section.',
  '-::~:~::~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~::~:~::-',
].join('\n')

export const zoom = [
  'Sam Doe is inviting you to a scheduled Zoom meeting.',
  '',
  'Join Zoom Meeting',
  'https://example.zoom.us/j/85512345678?pwd=abc',
  '',
  'Meeting ID: 855 1234 5678',
  'Passcode: 246810',
  '',
  '---',
  '',
  'One tap mobile',
  '+16465550188,,85512345678#,,,,*246810# US (New York)',
  '',
  'Find your local number: https://example.zoom.us/u/kdEXAMPLE',
].join('\n')

export const zoomFr = [
  'Sam Doe vous invite à une réunion Zoom planifiée.',
  '',
  'Participer à la réunion Zoom',
  'https://example.zoom.us/j/85512345678?pwd=abc',
  '',
  'ID de réunion : 855 1234 5678',
  'Code secret : 246810',
  '',
  '---',
  '',
  'Composer selon votre emplacement',
  '• +33 1 7095 0103 France',
].join('\n')
