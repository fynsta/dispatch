import { A_REFERENCE, bookingsIn, completedBy, linked, sameName, valueAfter, withCancelled, type EventsFor, type Mail } from './bookings.ts'
import { clean, connected, matchesJourney, reservation, type Found } from './journeys.ts'
import { nextDay } from '../text/dates.ts'
import { CLOCK, datesIn, timesOn, type Day } from '../text/maildates.ts'
import { wall } from '../text/markup.ts'
import { patternsFor, wordsFor } from '../text/languages.ts'
import type { Journey } from '../api/mail.js'

const TRAIN =
  /(?<![\p{L}\p{N}])(ICE|ICN|IC|ECE|EC|EN|NJ|RJX|RJ|IRE|IR|RE|RB|TGV|FR|FA|FB|ES|EST|WB|FLX|Frecciarossa|Frecciargento|Frecciabianca|Italo|Intercity|InterCity|EuroCity|Railjet|Nightjet|Eurostar|Thalys) ?(\d{1,5})(?![\p{L}\p{N}])/u
const BARE_PLATFORM = /^\d{1,2}[a-z]?$/i
const STOP_LINES_ABOVE = 3
const TRAIN_TRIP = { number: 'trainNumber', name: 'trainName', company: 'trainCompany', departure: 'departureStation', arrival: 'arrivalStation' }

export type Leg = { line: string | null; from: { name: string; platform?: string }; to: { name: string; platform?: string }; departs: string; arrives?: string; coach?: string; seat?: string; reference: string }

const journeysIn = (mail: Mail) =>
  connected(bookingsIn<Found, Journey>(mail, {
    type: 'TrainReservation',
    marked: (item) => reservation(item, TRAIN_TRIP),
    fromText: (lines, languages, sent) => fromText(lines, sent, languages),
    clean,
    fill: (marked, read) => {
      const textLeg = read.find((r) => r.departs === wall(marked.departs ?? '') && sameName(r.from?.name, marked.from?.name))
      return textLeg ? completedBy(marked, textLeg) : marked
    },
  }))

export const trainsOf = (mail: Mail): Journey[] => journeysIn(mail).booked

export const cancelledTrainsIn = (mail: Mail): Journey[] => journeysIn(mail).cancelled

export function trainsIn({ html, text, subject, date }: Mail, eventsFor: EventsFor<Journey> = () => []) {
  return linked(withCancelled(journeysIn({ html, text, subject, date })), date, eventsFor, matchesJourney)
}

function fromText(lines: readonly string[], sent: Date, languages: string[]): Leg[] {
  const departs = wordsFor('trainDeparts', languages)
  const arrives = wordsFor('trainArrives', languages)
  const marked = lines.flatMap((_, i) => {
    const stop = stopOn(lines, i, departs, sent, languages) ?? stopOn(lines, i, arrives, sent, languages)
    return stop ? [{ ...stop, leaves: Boolean(stopOn(lines, i, departs, sent, languages)) }] : []
  })
  const stops = marked.length ? marked : unmarkedStops(lines, languages)
  const reference = valueAfter(lines, wordsFor('reference', languages), A_REFERENCE)
  const legs: (Leg & { end: number })[] = []
  stops.forEach((from, k) => {
    const to = stops[k + 1]
    if (!from.leaves || !to || to.leaves) return
    const before = legs.at(-1)?.end ?? -1
    const train = trainIn(lines.slice(from.i, to.i + 1), languages) ?? trainIn(lines.slice(Math.max(before + 1, from.i - STOP_LINES_ABOVE), from.i), languages)
    const near = lines.slice(Math.max(before + 1, from.i - STOP_LINES_ABOVE), to.i + 3).join('\n')
    const whole = lines.join('\n')
    const seated = (feature: string) => near.match(wordsFor(feature, languages))?.[1] ?? (stops.length === 2 ? whole.match(wordsFor(feature, languages))?.[1] : undefined)
    const day = from.day ?? dayAround(lines, from.i, sent, languages)
    if (!day || !from.time) return
    const arrivesOn = to.day ?? (to.time && to.time < from.time ? nextDay(day) : day)
    legs.push({
      end: to.i,
      line: train,
      from: { name: from.station, platform: from.platform },
      to: { name: to.station, platform: to.platform },
      departs: `${day}T${from.time}`,
      arrives: to.time && `${arrivesOn}T${to.time}`,
      coach: seated('coach'),
      seat: seated('seat'),
      reference,
    })
  })
  return legs.map(({ end, ...leg }) => leg)
}

function stopOn(lines: readonly string[], i: number, marker: RegExp, sent: Date, languages: string[]) {
  const line = lines[i]
  const timed = line.match(new RegExp(`(?:${marker.source})\\s*:?\\s*(?:um |ore |at )?(${CLOCK})`, 'iu'))
  const label = timed ? null : line.match(new RegExp(`^(?:${marker.source})\\s*:\\s*`, 'iu'))
  if (!timed && !(label && timesOn(line).length)) return null
  const time = timesOn(timed ? timed[1] : line)[0]
  const platformOf = (text: string) => text.match(wordsFor('platform', languages))?.[1]
  const day = datesIn(line, sent, languages)[0]
  let station = rest(line, [timed?.[0], label?.[0], line.match(wordsFor('platform', languages))?.[0]], day)
  let dayAbove: Day | null = null
  if (!station) {
    for (let k = i - 1; k >= Math.max(0, i - STOP_LINES_ABOVE) && !station; k--) {
      const found = datesIn(lines[k], sent, languages)[0]
      if (found) dayAbove ??= found
      if (timesOn(lines[k]).length || TRAIN.test(lines[k])) break
      if (!found) station = rest(lines[k], [])
    }
  }
  if (!station) return null
  const below = lines[i + 1] ?? ''
  const platform = platformOf(line) ?? (BARE_PLATFORM.test(below) ? below : platformOf(below) && below.replace(wordsFor('platform', languages), '').trim() === '' ? platformOf(below) : undefined)
  return { i, station, time, day: day?.iso ?? dayAbove?.iso, platform }
}

function rest(line: string, taken: (string | undefined)[], day?: Day | null) {
  let text = line
  if (day) text = text.slice(0, day.index) + text.slice(day.index + day.length)
  for (const part of taken) if (part) text = text.replace(part, ' ')
  text = text
    .replace(new RegExp(CLOCK, 'gi'), ' ')
    .replace(/(?<!\p{L})(?:um|ore|at|uhr)(?!\p{L})/giu, ' ')
    .replace(/^[\s:,;|·–-]+|[\s:,;|·–-]+$/g, '')
    .trim()
  return (text.match(/\p{L}/gu)?.length ?? 0) >= 3 && text.length <= 60 && !/\d{1,2}[:.]\d{2}/.test(text) ? text : ''
}

function unmarkedStops(lines: readonly string[], languages: string[]) {
  const alone = new RegExp(`^${CLOCK}$`, 'iu')
  const stops = lines.flatMap((line, i) => {
    const station = alone.test(line.trim()) && rest(lines[i + 1] ?? '', [])
    return station ? [{ i, station, time: timesOn(line)[0], day: undefined, platform: undefined }] : []
  })
  return stops.flatMap((from, k) => {
    const to = stops[k + 1]
    return k % 2 === 0 && to && labelledTrainIn(lines.slice(from.i, to.i), languages) ? [{ ...from, leaves: true }, { ...to, leaves: false }] : []
  })
}

function trainIn(lines: readonly string[], languages: string[]) {
  for (const line of lines) {
    const match = line.match(TRAIN)
    if (match) return `${match[1]} ${match[2]}`
  }
  return labelledTrainIn(lines, languages)
}

function labelledTrainIn(lines: readonly string[], languages: string[]) {
  const labels = patternsFor('trainNumber', languages)
  return lines.flatMap((line) => labels.map((label) => line.match(label)?.[1])).find(Boolean) ?? null
}

function dayAround(lines: readonly string[], i: number, sent: Date, languages: string[]) {
  for (let k = i; k >= Math.max(0, i - 16); k--) {
    const day = !wordsFor('issued', languages).test(lines[k]) && datesIn(lines[k], sent, languages)[0]
    if (day) return day.iso
  }
  for (let k = i + 1; k < Math.min(lines.length, i + 6); k++) {
    const day = datesIn(lines[k], sent, languages)[0]
    if (day) return day.iso
  }
  return null
}
