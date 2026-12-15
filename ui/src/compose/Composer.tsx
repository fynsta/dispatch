import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { call } from '../api'
import { namesIn, namesInQuote, textOfHtml } from '../voice/spoken'
import { Availability } from '../calendar/Availability'
import { Confirm } from '../components/Confirm'
import { When } from '../components/When'
import { WriteBar } from '../ai/WriteBar'
import { Dictated, DictationStrip } from '../voice/Dictation'
import { remindChoices, sendChoices } from '../times'
import { withFirstName } from './drafts'
import { ComposerFields, ComposerHead } from './ComposerFields'
import { ComposerFind } from './ComposerFind'
import { ComposerText } from './ComposerText'
import { SnippetChoices, TemplateNaming } from './SnippetChoices'
import { ComposerFiles } from './ComposerFiles'
import { ComposerNotes } from './ComposerNotes'
import { ComposerAsk } from './ComposerAsk'
import { ComposerFoot } from './ComposerFoot'
import { ownEnd, signatureFor } from './signatures'
import { type RichText } from './Editor'
import type { Edit } from './rich'
import { nudgeKey } from './nudgeAsk'
import { t } from '../i18n'
import { composerKey, composingKey } from '../keys'
import { fadesOut } from '../fadesOut'
import { COMPOSING } from '../../../server/keys.ts'
import { useFind } from './useFind'
import { useWriteWithAi } from './useWriteWithAi'
import { useSnippets } from './snippets'
import { senderChoices } from './senders'
import { useDraftSaving, type Stored } from './useDraftSaving'
import { certified, useMessageSecurity } from './useMessageSecurity'
import { useComposerFiles, type Attaching } from './useComposerFiles'
import { useDictatedText } from './useDictatedText'
import { useGroupExposure } from './useGroupExposure'
import { useClosedLinks } from './useClosedLinks'
import { usePreSendQuestions, type Asking } from './usePreSendQuestions'
import type { Account, Identity } from '../../../server/api/accounts.ts'
import type { Draft, Saved, TemplateInfo } from '../../../server/api/compose.ts'
import { addressedTo } from '../../../server/text/addresses.ts'
import { useOwnAddresses } from '../app/useOwnAddresses'
import type { Snippet } from '../../../server/api/settings.ts'
import type { VoiceState } from '../../../server/api/voice.ts'
import { classes } from '../classes'

type Props = {
  draft: Draft
  attaching?: Attaching
  accounts: Account[]
  identities?: Record<string, Identity[]>
  signatures: Record<string, string>
  snippets: Snippet[]
  ai?: boolean
  spellcheck: boolean
  nudges: boolean
  voice?: VoiceState
  listen?: boolean
  onVoice?: (voice: VoiceState) => void
  onVoiceSettings?: () => void
  templates?: TemplateInfo[]
  onSaveTemplate?: (name: string, draft: Draft) => Promise<void>
  error?: string
  onSend: (draft: Draft, saved: Promise<Saved | undefined>) => void
  onSendAndDone?: (draft: Draft, saved: Promise<Saved | undefined>) => void
  onSendLater: (draft: Draft, at: Date, saved: Promise<Saved | undefined>) => void
  onClose: (stored?: Promise<Stored>) => void
  onPopOut?: (draft: Draft) => void
  windowed?: boolean
  closeRequest?: number
  bookingLink?: string | null
  shareRequest?: number
  bccRequest?: number
  onExposed?: (exposed: boolean) => void
}

export type Queued = { then: 'send'; done?: boolean } | { then: 'close' | 'window' } | { then: 'later'; at: Date }

export function Composer(props: Props) {
  const { draft: initial, attaching, accounts, identities = {}, signatures, snippets, ai = false, spellcheck, nudges, templates = [], error: initialError = '', onSend, onSendAndDone, onSendLater, onClose } = props
  const { onSaveTemplate, onPopOut, windowed = false, closeRequest = 0, voice, listen = false, onVoice = () => {}, onVoiceSettings, bookingLink = null, shareRequest = 0, bccRequest = 0, onExposed } = props
  const [draft, setDraft] = useState(initial)
  const latest = useRef(draft)
  latest.current = draft
  const [queued, setQueued] = useState<Queued | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const [sharing, setSharing] = useState(false)
  const shared = useRef<string[]>([])
  const [copies, setCopies] = useState(Boolean(initial.cc || initial.bcc))
  const showCopies = () => setCopies(true)
  const [error, setError] = useState(initialError)
  const [picking, setPicking] = useState<'later' | 'remind' | null>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const subject = useRef<HTMLInputElement>(null)
  const body = useRef<RichText | null>(null)
  const caret = useRef<[number, number] | null>(null)
  const placed = useRef(Boolean(initial.saved))

  useLayoutEffect(() => {
    if (!initial.to) return
    placed.current = true
    body.current?.focus()
    body.current?.setSelectionRange(0, 0)
  }, [])

  function apply(edit: Edit) {
    const area = body.current
    if (!area) return
    area.focus()
    area.apply(edit)
  }

  const choices = senderChoices({ accounts, identities, signatures, setDraft })
  const { senders } = choices
  const { isOwn } = useOwnAddresses(accounts, identities)
  const saving = useDraftSaving({ initial, draft, latest, forwarding: Boolean(attaching), signatures, certified: (d) => certified(accounts, d), windowed, onClose })
  const { status, setStatus } = saving
  const security = useMessageSecurity({ accounts, draft, setDraft, setStatus })
  const { sendingAccount, canSign, toggleSign, toggleEncrypt, toggleProtect } = security
  const signature = signatureFor(signatures, draft)
  const writer = useWriteWithAi({ ai, draft, setDraft, signature, body, caret, names: peopleNamed })
  const { writing, openWriting } = writer
  const files = useComposerFiles({
    attaching, draft, setDraft, latest, sendingAccount, arrived: saving.arrived, unqueue: () => setQueued(null), setError, unask: () => setAsking(null), ownEnd: (text) => ownEnd(text, signature), apply,
  })
  const { arriving, waiting } = files
  const exposure = useGroupExposure({ draft, setDraft, showCopies, bccRequest, onExposed })
  const links = useClosedLinks(draft)
  const questions = usePreSendQuestions({
    draft, setDraft, setAsking, sendingAccount, fromAddress: security.fromAddress, senderFor: choices.senderFor, sendAs: choices.sendAs, isOwn, nudges,
    arriving, uploading: files.uploading, tooLarge: files.tooLarge, notShared: links.notShared, encrypting: security.encrypting,
    unencryptable: security.unencryptable, body, subject, pickFiles: files.picker.open,
  })
  const { addressed, concerns, backTo } = questions

  const quoteText = useMemo(() => textOfHtml(draft.quote ?? '').slice(0, 20_000), [draft.quote])
  function peopleNamed() {
    const d = latest.current
    const me = senders.find((s) => s.account.id === d.accountId && (!d.from || s.email === d.from))
    return [...new Set([...namesIn(d.to, d.cc, d.bcc), ...namesInQuote(`${quoteText}\n${d.text}`), me?.name ?? '', me?.account.name ?? ''].filter(Boolean))]
  }
  const { d, afterword, tidy, undoDictation } = useDictatedText({
    voice, ai, listen, draft, latest, setDraft, body, subject, placed, quoteText, names: peopleNamed, apply, tidyUp: writer.tidyUp,
  })
  const offers = useSnippets({ snippets, templates, draft, setDraft, caret, setError, latest, showCopies, onSaveTemplate, body, signatures, setStatus })
  const finder = useFind({ draft, body, running: writer.running })
  const { findBar, go, openFind, closeFind } = finder

  useEffect(() => {
    if (waiting || !queued) return
    setQueued(null)
    if (queued.then === 'send') send(queued.done)
    else if (queued.then === 'later') sendLater(queued.at)
    else if (queued.then === 'window') popOut()
    else close()
  }, [files.arriving, files.uploading, queued])

  useEffect(() => {
    if (closeRequest) close()
  }, [closeRequest])

  useEffect(() => {
    if (shareRequest && bookingLink) setSharing(true)
  }, [shareRequest])

  useEffect(() => {
    if (bookingLink && draft.text.includes('{booking_link}')) setDraft((d) => ({ ...d, text: d.text.replaceAll('{booking_link}', () => bookingLink) }))
  }, [draft.text, bookingLink])

  useEffect(() => {
    if (windowed) document.title = draft.subject || t('New message')
  }, [windowed, draft.subject])

  useLayoutEffect(() => {
    if (caret.current === null) return
    body.current?.setSelectionRange(...caret.current)
    caret.current = null
  }, [draft.text])

  const setAddress = (field: 'to' | 'cc' | 'bcc') => (value: string) => (setDraft((d) => ({ ...d, [field]: value })), questions.setAddressError(''))

  const toggleReceipt = () => setDraft(({ receipt, ...d }) => (receipt ? d : { ...d, receipt: true }))

  function later() {
    if (!addressed()) return
    const asked = concerns()
    if (asked.length) return setAsking({ concerns: asked, then: 'later' })
    setPicking('later')
  }

  function anyway() {
    if (!asking) return
    questions.waive(asking.concerns)
    if (asking.then === 'send') send(asking.done)
    else later()
  }

  function nudgeFixOn(key: string) {
    const keyed = asking?.concerns.flatMap(({ nudge }) => (nudge && nudgeKey(nudge) === key.toUpperCase() ? [questions.fixFor(nudge)] : []))
    return keyed?.find(Boolean)
  }

  function send(done = false) {
    if (!addressed()) return
    const asked = concerns()
    if (asked.length) return setAsking({ concerns: asked, then: 'send', done })
    if (waiting) return setQueued({ then: 'send', done })
    if (done && onSendAndDone) onSendAndDone(...going())
    else onSend(...going())
  }

  function sendLater(at: Date) {
    if (waiting) return setQueued({ then: 'later', at })
    const [d, saved] = going()
    onSendLater(d, at, saved)
  }

  const going = () => saving.going(draft, named({ ...draft, ...security.sealing }))

  async function popOut() {
    if (!onPopOut) return
    if (arriving.length) return setQueued({ then: 'window' })
    onPopOut(await saving.handOver(draft))
  }

  function onBodyKey(e: globalThis.KeyboardEvent, area: RichText) {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && (undoDictation() || writer.undoWriting())) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    offers.onOfferKey(e, area)
  }

  async function close() {
    if (arriving.length) return setQueued({ then: 'close' })
    await saving.close()
  }

  function shareIn(text: string, id: string) {
    shared.current.push(id)
    setSharing(false)
    const area = body.current
    const from = area?.selectionStart ?? draft.text.length
    const to = area?.selectionEnd ?? from
    const before = draft.text.slice(0, from)
    const insert = `${before && !before.endsWith('\n') ? '\n' : ''}${text}\n`
    apply({ from, to, insert, select: [from + insert.length, from + insert.length] })
  }

  function discard() {
    if (saving.isEmpty(draft)) return discarded()
    setDiscarding(true)
  }

  const discarded = () => saving.discard(() => shared.current.map((id) => call('DELETE /api/booking/links/:id', { id })))

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (!writing && d.key(e)) return e.preventDefault(), e.stopPropagation()
    const pressed = composerKey(e)
    const is = (...ids: (keyof typeof COMPOSING)[]) => ids.some((id) => COMPOSING[id] === pressed)
    if (ai && afterword && is('ai')) return e.preventDefault(), e.stopPropagation(), tidy()
    const fix = asking && !e.metaKey && !e.ctrlKey && !e.altKey && (e.target as HTMLElement).closest('.ask') ? nudgeFixOn(e.key) : undefined
    if (asking && is('send', 'send-done', 'send-later')) anyway()
    else if (asking && e.key === 'Escape') backTo('body')
    else if (fix) fix()
    else if (offers.naming !== null && e.key === 'Escape') (offers.setNaming(null), body.current?.focus())
    else if (is('find', 'replace')) openFind(is('replace') ? 'replace' : 'find')
    else if (is('find-next', 'find-previous')) findBar ? go(is('find-previous') ? -1 : 1) : openFind('find')
    else if (findBar && e.key === 'Escape') closeFind()
    else if (is('pop-out') && onPopOut) popOut()
    else if (is('send-later')) later()
    else if (is('remind')) setPicking('remind')
    else if (ai && is('ai')) openWriting()
    else if (is('sign') && canSign) toggleSign()
    else if (is('encrypt') && canSign) toggleEncrypt()
    else if (is('protect')) toggleProtect()
    else if (is('receipt')) toggleReceipt()
    else if (is('send-done') && onSendAndDone) send(true)
    else if (is('send', 'send-done')) send()
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const waitingFor = queued && (files.uploading.length ? t('Waiting for your {cloud}…', { cloud: files.cloud }) : t('Waiting for the attachments…'))
  const backToText = () => body.current?.focus()
  return (
    <div ref={windowed ? undefined : fadesOut}className={windowed ? 'window-scrim' : 'scrim'} {...files.dropping}>
      <div className={classes('composer', windowed && 'windowed', files.filesOver && 'taking-files')} data-drop={t('Drop to attach')} onKeyDown={onKeyDown}>
        {!windowed && <ComposerHead subject={draft.subject} onPopOut={onPopOut && popOut} onClose={close} />}
        <ComposerFields
          draft={draft}
          initial={initial}
          senders={choices}
          setAddress={setAddress}
          copies={copies}
          setCopies={setCopies}
          subject={subject}
          onSubject={(text) => setDraft((d) => ({ ...d, subject: text }))}
          spellcheck={spellcheck}
        />
        {writing && <WriteBar mode={writing.mode} running={writer.running} error={writer.writeError} onAsk={(instruction) => writer.write(instruction)} onClose={writer.closeWriting} voice={voice} tidying={writing.tidy} />}
        <ComposerFind find={finder} spellcheck={spellcheck} running={writer.running} />
        <ComposerText
          draft={draft}
          setDraft={setDraft}
          body={body}
          placed={placed}
          files={files}
          links={links}
          offers={offers}
          found={finder.found}
          onKeyDown={onBodyKey}
          isOwn={isOwn}
          spellcheck={spellcheck}
          running={writer.running}
          hints={{ snippets: snippets.length > 0, templates: templates.length > 0, ai, dictation: d.usable }}
        />
        <SnippetChoices offers={offers} />
        <ComposerFiles draft={draft} files={files} account={sendingAccount} fromAddress={security.fromAddress} />
        <ComposerNotes draft={draft} links={links} exposure={exposure} security={security} inside={files.inside} error={questions.addressError || error} />
        <TemplateNaming offers={offers} />
        <ComposerAsk asking={asking} questions={questions} files={files} links={links} onAnyway={anyway} />
        <DictationStrip d={d} voice={voice} after={afterword && <Dictated words={afterword.words} onTidy={ai ? () => tidy() : undefined} />} onVoice={onVoice} onSetup={onVoiceSettings} />
        <ComposerFoot
          draft={draft}
          setDraft={setDraft}
          files={files}
          security={security}
          d={d}
          onSend={send}
          sendsAndDone={Boolean(onSendAndDone)}
          onLater={later}
          onPick={setPicking}
          onReceipt={toggleReceipt}
          onShare={bookingLink ? () => setSharing(true) : undefined}
          onTemplate={onSaveTemplate && (() => (setAsking(null), offers.setNaming('')))}
          onWrite={ai ? openWriting : undefined}
          status={waitingFor || status}
          onDiscard={discard}
        />
      </div>
      {picking && (
        <When
          title={picking === 'later' ? t('Send later') : t('Remind me if nobody answers by')}
          choices={picking === 'later' ? sendChoices() : remindChoices()}
          onPick={picking === 'later' ? sendLater : (at) => setDraft((d) => ({ ...d, remind: at.toISOString() }))}
          onClose={() => (setPicking(null), backToText())}
        />
      )}
      {sharing && (
        <Availability
          to={addressedTo({ to: draft.to, cc: draft.cc })}
          accounts={accounts}
          accountId={draft.accountId}
          onInsert={(text, link) => shareIn(text, link.id)}
          onClose={() => (setSharing(false), backToText())}
        />
      )}
      {discarding && (
        <Confirm
          title={t('Discard this draft?')}
          detail={t('It is removed from Drafts too. This can’t be undone.')}
          confirm={t('Discard')}
          cancel={t('Keep')}
          danger
          onConfirm={discarded}
          onClose={() => (setDiscarding(false), backToText())}
        />
      )}
    </div>
  )
}

const named = (d: Draft) => {
  const first = d.to || d.cc || d.bcc
  return first && d.text.includes('{first_name}') ? { ...d, text: withFirstName(d.text, first) } : d
}
