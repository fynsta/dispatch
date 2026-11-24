import { describe, expect, it } from 'vitest'
import { joinedNotes, splitNotes } from './notes.ts'
import { line, meet, teams, teamsDe, zoom, zoomFr } from '../../test/meeting-blocks.ts'

describe('an event’s notes', () => {
  it('keeps what was written apart from the Teams block', () => {
    expect(splitNotes(`**Agenda**\n- Budget\n\n${teams}`)).toEqual({ notes: '**Agenda**\n- Budget', link: null, block: teams })
  })

  it('keeps what was written apart from Google Meet’s and Zoom’s blocks', () => {
    expect(splitNotes(`Bring the plans.\n\n${meet}`)).toEqual({ notes: 'Bring the plans.', link: null, block: meet })
    expect(splitNotes(`${zoom}\n\nSee you there.`)).toEqual({ notes: 'See you there.', link: null, block: zoom })
  })

  it('find the blocks in any language', () => {
    expect(splitNotes(`Unterlagen mitbringen.\n\n${teamsDe}`)).toEqual({ notes: 'Unterlagen mitbringen.', link: null, block: teamsDe })
    expect(splitNotes(`${zoomFr}\n\nÀ bientôt.`)).toEqual({ notes: 'À bientôt.', link: null, block: zoomFr })
  })

  it('leave a line of underscores of the user’s own in the notes', () => {
    expect(splitNotes(`Before\n${line}\nAfter`)).toEqual({ notes: `Before\n${line}\nAfter`, link: null, block: null })
  })

  it('keeps the meeting’s link and block after editing', () => {
    const split = splitNotes(`Join: https://meet.example/room\n\nOld notes\n\n${teams}`)
    expect(split).toMatchObject({ notes: 'Old notes', link: 'https://meet.example/room' })
    expect(joinedNotes({ ...split, notes: 'New notes' })).toBe(`Join: https://meet.example/room\n\nNew notes\n\n${teams}`)
  })
})
