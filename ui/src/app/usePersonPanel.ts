import { useEffect, useState } from 'react'
import { isFeed } from '../mail/threadFacts'
import { stepped } from '../listKeys'
import { t } from '../i18n'
import { rowsOf, type PersonRow } from '../people/PersonPanel'
import { correspondentOf, idsOf, newestFromOthers, othersAmong } from '../mail/threads'
import type { QuickLook } from '../mail/FileViewer'
import { useData } from './data'
import { useList } from './listing'
import { useCalled } from '../useCalled'
import type { PersonFile, PersonInfo } from '../../../server/api/people.ts'
import type { Person } from '../../../server/api/person.ts'
import type { Summary } from '../../../server/api/mail.ts'
import type { Settings } from '../../../server/api/settings.ts'

export function usePersonPanel({
  listed,
  dayShown,
  roomForPerson,
  openAlone,
  look,
}: {
  listed: { name: string; address: string } | null | undefined
  dayShown: Date | null
  roomForPerson: () => boolean
  openAlone: (m: Summary) => void
  look: QuickLook
}) {
  const { openThread, openConversation } = useList()
  const { settings, saveSettings, notify, isOwn, bodies } = useData()
  const [focusedMessage, setFocusedMessage] = useState<Summary | null>(null)
  const [personPicked, setPersonPicked] = useState<string | null>(null)
  const [clickedIn, setClickedIn] = useState<{ person: Person; threadId: string } | null>(null)
  const [people, setPeople] = useState<Record<string, PersonInfo>>({})
  const [personOver, setPersonOver] = useState(false)
  const [personRow, setPersonRow] = useState<number | null>(null)
  const [copiedTo, setCopiedTo] = useState<Record<string, Person[]>>({})

  const personSettings = settings.person
  const personThread = openThread && !isFeed(openThread) ? openThread : null
  const readList = personThread ? (openConversation ?? personThread.messages) : []
  const clickedHere = clickedIn && clickedIn.threadId === personThread?.id ? [clickedIn.person] : []
  const peopleHere = othersAmong([...readList.flatMap((m) => [m.from, ...m.to, ...(copiedTo[m.id] ?? [])]), ...clickedHere], isOwn)
  const focusedHere = focusedMessage && readList.some((m) => m.id === focusedMessage.id) ? focusedMessage : null
  const newestHere = newestFromOthers(readList, isOwn) ?? readList.at(-1)
  const shownPerson: Person | undefined = listed
    ? { name: listed.name, address: listed.address }
    : (peopleHere.find((p) => p.address!.toLowerCase() === personPicked) ??
      (focusedHere && correspondentOf(focusedHere, isOwn)) ??
      (newestHere && correspondentOf(newestHere, isOwn)))
  const shownAddress = shownPerson?.address?.toLowerCase() ?? null
  const personInfo = shownAddress ? (people[shownAddress] ?? null) : null
  const personVisible = !dayShown && (Boolean(listed) || Boolean(personThread && shownPerson && ((!personSettings.hidden && roomForPerson()) || personOver)))
  const personRows = rowsOf(personInfo, { threadId: personThread?.latest.threadId ?? null, ids: idsOf(readList) })

  useEffect(() => {
    setPersonPicked(null)
    setPersonRow(null)
    if (!personThread) setPersonOver(false)
  }, [personThread?.id])

  const [askedAgain, setAskedAgain] = useState(0)
  const askAgain = () => setAskedAgain((n) => n + 1)
  useCalled('GET /api/person', personVisible && shownAddress ? [{ address: shownAddress }] : null, [personVisible, shownAddress, askedAgain], (info) =>
    setPeople((known) => ({ ...known, [shownAddress!]: info })),
  )

  const savePerson = (changes: NonNullable<Settings['person']>) => saveSettings({ person: { ...settings.person, ...changes } })

  function leavePerson() {
    setPersonOver(false)
    setPersonRow(null)
  }

  function togglePerson() {
    if (personOver) return leavePerson()
    if (roomForPerson()) savePerson({ hidden: !personSettings.hidden })
    else setPersonOver(true)
  }

  function hidePerson() {
    if (personOver) return leavePerson()
    savePerson({ hidden: true })
  }

  function stepPerson(delta: number) {
    if (peopleHere.length < 2) return
    const at = peopleHere.findIndex((p) => p.address!.toLowerCase() === shownAddress)
    setPersonPicked(peopleHere[stepped(at, delta, peopleHere.length, { wrap: true })].address!.toLowerCase())
    setPersonRow(null)
  }

  function intoPerson() {
    if (!personThread || !shownPerson) return false
    if (!personVisible || !roomForPerson()) setPersonOver(true)
    setPersonRow(0)
    return true
  }

  function openPersonRow(row: PersonRow) {
    leavePerson()
    openAlone(row.kind === 'conversation' ? row.summary : row.file.message)
  }

  const shows = (file: PersonFile) => look.shows({ filename: file.name, contentType: file.type })

  async function quickLookPersonFile(file: PersonFile) {
    try {
      const message = await bodies.get(file.message)
      const attachment = message.attachments.find((a) => a.filename === file.name)
      if (attachment) look.open(file.message, attachment.index)
      else notify(t('{file} is no longer in that message.', { file: file.name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  return {
    people,
    setPeople,
    setPersonPicked,
    personThread,
    peopleHere,
    shownPerson,
    shownAddress,
    personInfo,
    personVisible,
    personRows,
    personRow,
    setPersonRow,
    personOver,
    setPersonOver,
    pick: (address: string) => (setPersonPicked(address.toLowerCase()), setPersonRow(null)),
    picked: personPicked !== null,
    focus: (m: Summary) => (setFocusedMessage(m), setPersonPicked(null)),
    clicked: (p: Person) => {
      if (!p.address || isOwn(p)) return
      setPersonPicked(p.address.toLowerCase())
      if (openThread) setClickedIn({ person: p, threadId: openThread.id })
      if (!personVisible) setPersonOver(true)
    },
    copied: (summary: Summary, cc: Person[]) => void (cc.length && setCopiedTo((known) => ({ ...known, [summary.id]: cc }))),
    savePerson,
    askAgain,
    peopleVersion: askedAgain,
    togglePerson,
    hidePerson,
    leavePerson,
    stepPerson,
    intoPerson,
    openPersonRow,
    fileLook: { shows, open: quickLookPersonFile },
  }
}
