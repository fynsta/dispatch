import { describe, expect, it } from 'vitest'
import { dialInOf, placeOf } from './meetings.ts'
import { meet, teams, teamsDe, zoom, zoomFr } from '../../test/meeting-blocks.ts'

const teamsLink = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x'

describe('placeOf', () => {
  it('names the service in place of what only says it', () => {
    expect(placeOf('Microsoft Teams-Besprechung', teamsLink)).toEqual({ place: '', online: 'Teams' })
    expect(placeOf(teamsLink, teamsLink)).toEqual({ place: '', online: 'Teams' })
  })

  it('keeps a room beside the service', () => {
    expect(placeOf('Room 3.14; Microsoft Teams Meeting', teamsLink)).toEqual({ place: 'Room 3.14', online: 'Teams' })
  })

  it('keeps the location of a meeting without a link', () => {
    expect(placeOf('Microsoft Teams Meeting', null)).toEqual({ place: 'Microsoft Teams Meeting', online: null })
  })
})

describe('dialInOf', () => {
  const teamsNumbers = { id: '312 456 789 012', passcode: 'Ab3Cd4', phone: { number: '+1 323-555-0100', dial: '+13235550100,,123456789#' }, pin: '123 456 789#', numbers: 'https://dialin.teams.microsoft.com/x' }

  it('reads the numbers of Teams, Google Meet and Zoom', () => {
    expect(dialInOf(teams)).toEqual(teamsNumbers)
    expect(dialInOf(meet)).toMatchObject({ id: null, phone: { number: '+1 224-555-0137', dial: '+12245550137,,123456789#' }, pin: '123456789#', numbers: 'https://tel.meet/abc-defg-hij?pin=123456789' })
    expect(dialInOf(zoom)).toMatchObject({ id: '855 1234 5678', passcode: '246810', phone: { number: '+16465550188', dial: '+16465550188,,85512345678#,,,,*246810#' } })
  })

  it('reads them in any language', () => {
    expect(dialInOf(teamsDe)).toEqual(teamsNumbers)
    expect(dialInOf(zoomFr)).toMatchObject({ id: '855 1234 5678', passcode: '246810', phone: { number: '+33 1 7095 0103' } })
  })

  it('is null for a block without numbers', () => {
    expect(dialInOf('Join with Google Meet: https://meet.google.com/abc-defg-hij')).toBeNull()
  })
})
