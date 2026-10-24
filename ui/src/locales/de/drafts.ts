export default {
  'From: {from}': 'Von: {from}',
  'Date: {date}': 'Datum: {date}',
  'Subject: {subject}': 'Betreff: {subject}',
  'To: {to}': 'An: {to}',
  // forgotten.ts knows this line, to leave what it introduces out of what the user wrote.
  '---------- Forwarded message ----------': '---------- Weitergeleitete Nachricht ----------',
  'On {date}, {name} wrote:': 'Am {date} schrieb {name}:',
  '---------- Forwarded conversation ----------': '---------- Weitergeleitete Konversation ----------',
} satisfies Record<string, string>
