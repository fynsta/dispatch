import { describe, expect, it } from 'vitest'
import { joinedNotes, splitNotes } from './notes.ts'

const line = '_'.repeat(80)
const teams = [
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

const meet = [
  '-::~:~::~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~::~:~::-',
  'Join with Google Meet: https://meet.google.com/abc-defg-hij',
  'Or dial: (US) +1 224-555-0137 PIN: 123456789#',
  'More phone numbers: https://tel.meet/abc-defg-hij?pin=123456789',
  '',
  'Please do not edit this section.',
  '-::~:~::~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~::~:~::-',
].join('\n')

const zoom = [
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

describe('an event’s notes', () => {
  it('keep what was written apart from Teams’ block to join, and read how to dial in from it', () => {
    expect(splitNotes(`**Agenda**\n- Budget\n\n${teams}`)).toEqual({
      notes: '**Agenda**\n- Budget',
      link: null,
      block: teams,
      dialIn: {
        id: '312 456 789 012',
        passcode: 'Ab3Cd4',
        phone: { number: '+1 323-555-0100', dial: '+13235550100,,123456789#' },
        pin: '123 456 789#',
        numbers: 'https://dialin.teams.microsoft.com/x',
      },
    })
  })

  it('read Google Meet’s number with its PIN, and Zoom’s one-tap number', () => {
    expect(splitNotes(`Bring the plans.\n\n${meet}`)).toMatchObject({
      notes: 'Bring the plans.',
      dialIn: { id: null, phone: { number: '+1 224-555-0137', dial: '+12245550137,,123456789#' }, pin: '123456789#', numbers: 'https://tel.meet/abc-defg-hij?pin=123456789' },
    })
    expect(splitNotes(`${zoom}\n\nSee you there.`)).toMatchObject({
      notes: 'See you there.',
      block: zoom,
      dialIn: { id: '855 1234 5678', passcode: '246810', phone: { number: '+16465550188', dial: '+16465550188,,85512345678#,,,,*246810#' } },
    })
  })

  it('find the blocks and their numbers in any language', () => {
    const teamsDe = teams
      .replace('Microsoft Teams meeting', 'Microsoft Teams-Besprechung')
      .replace('Join the meeting now', 'Jetzt an der Besprechung teilnehmen')
      .replace('Meeting ID', 'Besprechungs-ID')
      .replace('Passcode', 'Kennung')
      .replace('Dial in by phone', 'Telefonische Einwahl')
      .replace('Find a local number', 'Lokale Nummer suchen')
      .replace('Phone conference ID', 'Konferenz-ID für Telefon')
    expect(splitNotes(`Unterlagen mitbringen.\n\n${teamsDe}`)).toEqual({
      notes: 'Unterlagen mitbringen.',
      link: null,
      block: teamsDe,
      dialIn: {
        id: '312 456 789 012',
        passcode: 'Ab3Cd4',
        phone: { number: '+1 323-555-0100', dial: '+13235550100,,123456789#' },
        pin: '123 456 789#',
        numbers: 'https://dialin.teams.microsoft.com/x',
      },
    })
    const zoomFr = [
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
    expect(splitNotes(`${zoomFr}\n\nÀ bientôt.`)).toMatchObject({
      notes: 'À bientôt.',
      block: zoomFr,
      dialIn: { id: '855 1234 5678', passcode: '246810', phone: { number: '+33 1 7095 0103' } },
    })
  })

  it('leave a line of underscores of the user’s own in the notes', () => {
    expect(splitNotes(`Before\n${line}\nAfter`)).toEqual({ notes: `Before\n${line}\nAfter`, link: null, block: null, dialIn: null })
  })

  it('go back together with the meeting’s link and block after editing', () => {
    const split = splitNotes(`Join: https://meet.example/room\n\nOld notes\n\n${teams}`)
    expect(split).toMatchObject({ notes: 'Old notes', link: 'https://meet.example/room' })
    expect(joinedNotes({ ...split, notes: 'New notes' })).toBe(`Join: https://meet.example/room\n\nNew notes\n\n${teams}`)
  })
})
