import { BellRing, CalendarClock, CaseSensitive, ChevronDown, ChevronUp, CheckCheck, Clock, FileLock, KeyRound, LayoutTemplate, Link2, Lock, LockOpen, MailCheck, MailX, Mic, Paperclip, Quote, ShieldCheck, ShieldOff, Sparkles, SquareArrowOutUpRight, TextCursorInput, TextSearch, Trash2, X } from 'lucide-react'
import type { ButtonHTMLAttributes, ChangeEvent, DragEvent, KeyboardEvent, ReactNode } from 'react'
import { AllowAccess } from '../settings/Access'
import { AddressInput } from './AddressInput'
import { Availability } from '../calendar/Availability'
import { Confirm } from '../components/Confirm'
import { ContextMenu } from '../components/ContextMenu'
import { More, spilled, spilling } from '../components/More'
import { WriteBar } from '../ai/WriteBar'
import type { Account, Attachment, ContactGroup, Draft, Saved, Snippet, TemplateInfo, VoiceState } from '../api'
import { Dictated, DictationStrip, useDictation } from '../voice/Dictation'
import { useDarkScheme } from '../mail/appearance'
import { isAddress } from '../../../server/mail/addresses.ts'
import { addressesIn } from './drafts'
import { Editor, type RichText } from './Editor'
import { size } from './largest'
import { NudgeAsk } from './NudgeAsk'
import { t, tn, tx } from '../i18n'
import { When } from '../components/When'
import { describe, remindChoices, sendChoices } from '../times'
import { shown, titled } from '../keys'
import { QuoteFrame } from './QuoteFrame'
import type * as React from 'react'
import type { Match } from './find'
import type { Asking, Offer, Queued, Typing } from './Composer'
import type { Writing } from './useWriteWithAi'


/** A snippet's or template's name, as the line offering it shows it. */
const nameOf = (offer: Offer) => ('snippet' in offer ? offer.snippet.name : offer.template.name)

/** A button below the message, its icon alone; resting on it shows `tip`, or its name, with its key. Short of room, it goes into the ⋯. */
function Action({ icon, label, tip = label, keys, ...button }: { icon: ReactNode; label: string; tip?: string; keys?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className="icon action spills" aria-label={label} title={titled(tip, keys && shown(keys))} {...button}>
      {icon}
    </button>
  )
}

/** What the composer shows: its head, the fields, the text, the files, the notices before it goes, and its buttons. */
export function composerLayout(scope: ComposerLayoutScope) {
  const {
    noReply, removeNoReply, windowed, dropping, filesOver, onKeyDown, draft, onPopOut, popOut, close, senders, senderKey, setSender,
    setAddress, initial, copies, setCopies, subject, set, spellcheck, writing, running, writeError, write,
    closeWriting, voice, findBar, findField, finding, look, onFindKey, replaced, matches, match, go, openFind,
    closeFind, replaceField, replace, replaceEvery, body, setDraft, d, notice, onBodyKey, found, imageSrc,
    documentName, files, setFilesOver, putIn, setTyping, placed, snippets, templates, ai, setShowQuote, showQuote, forwarded,
    dark, offered, choice, insert, setChoice, arriving, uploading, cloud, setFileMenu, total, tooLarge, serverSaid,
    fromAddress, limit, canShare, shareAsLinks, overLimit, unshared, own, closed, closedText, exposed, moveToBcc,
    setExposureSettled, inside, fileMenu, addressError, error, encrypting, unencryptable, lookForKeys,
    toggleProtect, canSign, protecting, copyPassword, copied, looked, naming, saveTemplate, setNaming, asking,
    refused, removeLargest, backTo, anyway, fixNudge, afterword, tidy, onVoice, onVoiceSettings, send, onSendAndDone, later,
    setPicking, toggleReceipt, attach, bookingLink, setSharing, keyHere, attachedKey, toggleKey, onSaveTemplate,
    setAsking, openWriting, signing, toggleSign, toggleEncrypt, queued, status, discard, picking,
    sendLater, sharing, shareIn, discarding, discarded, setDiscarding
  } = scope
  return (
    <div className={windowed ? 'window-scrim' : 'scrim'} {...dropping}>
      <div className={['composer', windowed && 'windowed', filesOver && 'taking-files'].filter(Boolean).join(' ')} data-drop={t('Drop to attach')} onKeyDown={onKeyDown}>
        {!windowed && (
          <div className="composer-head">
            <span>{draft.subject || t('New message')}</span>
            <span className="composer-head-actions">
              {onPopOut && (
                <button className="icon" onClick={popOut} title={titled(t('Open in its own window'), shown('⇧⌘O'))} aria-label={t('Open in its own window')}>
                  <SquareArrowOutUpRight size={15} />
                </button>
              )}
              <button className="icon" onClick={close} title={titled(t('Close and keep the draft'), 'Esc')} aria-label={t('Close and keep the draft')}>
                <X size={16} />
              </button>
            </span>
          </div>
        )}
        {senders.length > 1 && (
          <label className="field">
            <span>{t('From')}</span>
            <select value={senderKey(draft.accountId, draft.from)} onChange={setSender}>
              {senders.map((s) => (
                <option key={senderKey(s.account.id, s.email)} value={senderKey(s.account.id, s.email)}>
                  {s.name ? `${s.name} <${s.email}>` : s.email}
                </option>
              ))}
              {/* A draft from an address no longer listed keeps it until another is picked. */}
              {draft.from && !senders.some((s) => s.account.id === draft.accountId && s.email === draft.from) && (
                <option value={senderKey(draft.accountId, draft.from)}>{draft.from}</option>
              )}
            </select>
          </label>
        )}
        <label className="field">
          <span>{t('To')}</span>
          <AddressInput label={t('To')} value={draft.to} onChange={setAddress('to')} autoFocus={!initial.to} />
          {!copies && (
            <button className="link" onClick={() => setCopies(true)}>
              {t('Cc Bcc')}
            </button>
          )}
        </label>
        {copies && (
          <>
            <label className="field">
              <span>{t('Cc')}</span>
              <AddressInput label={t('Cc')} value={draft.cc} onChange={setAddress('cc')} />
            </label>
            <label className="field">
              <span>{t('Bcc')}</span>
              <AddressInput label={t('Bcc')} value={draft.bcc} onChange={setAddress('bcc')} />
            </label>
          </>
        )}
        <label className="field">
          <span>{t('Subject')}</span>
          <input ref={subject} value={draft.subject} onChange={set('subject')} spellCheck={spellcheck} />
        </label>
        {writing && <WriteBar mode={writing.mode} running={running} error={writeError} onAsk={(instruction) => write(instruction)} onClose={closeWriting} voice={voice} tidying={writing.tidy} />}
        {findBar && (
          <div className="find-bar" role="search" aria-label={findBar === 'replace' ? t('Find and replace') : t('Find')}>
            <TextSearch size={15} />
            <input ref={findField} value={finding.query} onChange={(e) => look({ query: e.target.value })} onKeyDown={onFindKey} placeholder={t('Find')} aria-label={t('Find')} spellCheck={false} />
            <span className="muted small nowrap" aria-live="polite">
              {replaced !== null
                ? tn(replaced, 'Replaced one', 'Replaced {n}', { n: replaced })
                : finding.query && (matches.length ? t('{n} of {count}', { n: match + 1, count: matches.length }) : t('Not found'))}
            </span>
            <span className="find-actions">
              <button className="icon small" aria-pressed={finding.matchCase} aria-label={t('Match case')} title={t('Match case')} onMouseDown={(e) => e.preventDefault()} onClick={() => look({ matchCase: !finding.matchCase })}>
                <CaseSensitive size={15} />
              </button>
              <button className="icon small" aria-label={t('Previous match')} title={titled(t('Previous match'), shown('⇧⌘G'))} disabled={!matches.length} onMouseDown={(e) => e.preventDefault()} onClick={() => go(-1)}>
                <ChevronUp size={15} />
              </button>
              <button className="icon small" aria-label={t('Next match')} title={titled(t('Next match'), shown('⌘G'))} disabled={!matches.length} onMouseDown={(e) => e.preventDefault()} onClick={() => go(1)}>
                <ChevronDown size={15} />
              </button>
              {findBar === 'find' && (
                <button className="ghost small" onClick={() => openFind('replace')} title={shown('⌥⌘F')}>
                  {t('Replace')}
                </button>
              )}
              <button className="icon small" aria-label={t('Close')} title={titled(t('Close'), 'Esc')} onClick={closeFind}>
                <X size={14} />
              </button>
            </span>
            {findBar === 'replace' && (
              <div className="find-replace">
                <input ref={replaceField} value={finding.replacement} onChange={(e) => look({ replacement: e.target.value })} onKeyDown={onFindKey} placeholder={t('Replace with')} aria-label={t('Replace with')} spellCheck={spellcheck} />
                <button className="ghost small" disabled={match < 0 || running} onClick={replace}>
                  {t('Replace')} <kbd>↵</kbd>
                </button>
                <button className="ghost small" disabled={!matches.length || running} onClick={replaceEvery}>
                  {t('Replace all')} <kbd>{shown('⌥↵')}</kbd>
                </button>
              </div>
            )}
          </div>
        )}
        <div className="composer-text">
          <Editor
            areaRef={(area) => (body.current = area)}
            value={draft.text}
            onChange={(text) => setDraft((d) => ({ ...d, text }))}
            onSelect={notice}
            onKeyDown={onBodyKey}
            label={t('Message')}
            spellCheck={spellcheck}
            readOnly={running}
            found={found}
            imageSrc={imageSrc}
            nameOf={documentName}
            onFiles={(files, area) => (setFilesOver(false), putIn(files, area))}
            onBlur={() => setTyping(null)}
            onMouseDown={(e, area) => {
              if (placed.current) return
              // The first click lands above the signature too, wherever in the body it was.
              e.preventDefault()
              area.focus()
            }}
            onFocus={(area) => {
              if (placed.current) return
              placed.current = true
              area.setSelectionRange(0, 0)
            }}
            after={
              forwarded ? (
                <div className="composer-forwarded">
                  <QuoteFrame html={forwarded} images={!!draft.quoteImages} dark={dark} />
                  <button className="icon small" aria-label={t('Leave out the forwarded message')} title={t('Leave out the forwarded message')} onClick={() => setDraft(({ quote, ...d }) => d)}>
                    <X size={12} />
                  </button>
                </div>
              ) : draft.quote && (
                <div className="quoted">
                  <button className="ghost small" onClick={() => setShowQuote((shown) => !shown)} aria-expanded={showQuote}>
                    <Quote size={14} /> {showQuote ? t('Hide the quoted message') : t('Quoted message')}
                  </button>
                  <button className="icon small" aria-label={t('Leave out the quoted message')} title={t('Leave out the quoted message')} onClick={() => setDraft(({ quote, ...d }) => d)}>
                    <X size={12} />
                  </button>
                  {showQuote && <QuoteFrame html={draft.quote} images={!!draft.quoteImages} dark={dark} />}
                </div>
              )
            }
            placeholder={[
              t('Write your message…'),
              (snippets.length || templates.length) && (templates.length ? t('Type ; for a snippet or template.') : t('Type ; for a snippet.')),
              ai && shown(t('⌘J writes it with AI.')),
              d.usable && shown(t('⌘D dictates.')),
            ]
              .filter(Boolean)
              .join(' ')}
          />
        </div>
        {offered.length > 0 && (
          <div className="snippets" role="listbox">
            {offered.map((offer, i) => (
              <div
                key={`${'template' in offer ? 'template' : 'snippet'} ${nameOf(offer)}`}
                role="option"
                aria-selected={i === choice}
                className="snippet-choice"
                data-selected={i === choice || undefined}
                onMouseDown={(e) => (e.preventDefault(), insert(offer))}
                onMouseEnter={() => setChoice(i)}
              >
                <strong>;{nameOf(offer)}</strong>
                {'template' in offer ? (
                  <>
                    <span className="tag">
                      <LayoutTemplate size={12} /> {t('Template')}
                    </span>
                    <span className="muted">{[offer.template.subject, offer.template.text.replace(/\s+/g, ' ')].filter(Boolean).join(' · ')}</span>
                    {offer.template.attachments.some((a) => !a.cid) && (
                      <span className="muted small nowrap">
                        <Paperclip size={12} /> {offer.template.attachments.filter((a) => !a.cid).length}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="muted">{offer.snippet.text.replace(/\s+/g, ' ')}</span>
                )}
              </div>
            ))}
          </div>
        )}
        {(draft.attachments.some((a) => !a.cid) || arriving.length > 0) && (
          <div className="files">
            {arriving.map((name, i) => (
              <span key={`arriving ${i}`} className="file arriving" title={t('Attaching…')}>
                <span className="spinner inline" /> {name}
              </span>
            ))}
            {draft.attachments.map((a, i) => !a.cid && (
              <span
                key={i}
                className={uploading.includes(a) ? 'file arriving' : 'file'}
                title={uploading.includes(a) ? t('Putting it in your {cloud}…', { cloud }) : undefined}
                onContextMenu={(e) => (e.preventDefault(), setFileMenu({ x: e.clientX, y: e.clientY, at: i }))}
              >
                {uploading.includes(a) ? <span className="spinner inline" /> : <Paperclip size={14} />} {a.filename}
                <button
                  className="icon small"
                  aria-label={t('Remove {file}', { file: a.filename })}
                  title={t('Remove')}
                  onClick={() => setDraft((d) => ({ ...d, attachments: d.attachments.filter((_, j) => j !== i) }))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
            {total > 0 && <span className={tooLarge ? 'files-total over' : 'files-total'}>{size(total)}</span>}
          </div>
        )}
        {tooLarge && (
          <div className="note unencryptable too-large">
            {serverSaid
              ? t('The attachments come to {size}, more than {account} can send: up to {limit}.', { size: size(total), account: fromAddress, limit: size(limit) })
              : t('The attachments come to {size}; most mail servers take up to {limit}.', { size: size(total), limit: size(limit) })}{' '}
            {canShare ? t('Remove some, or share them as links to your {cloud}.', { cloud }) : t('Remove some, or share them as a link.')}
            {canShare && !uploading.length && (
              <button className="link" onClick={() => shareAsLinks()}>
                {tn(overLimit().length, 'Share it as a link', 'Share them as links')}
              </button>
            )}
          </div>
        )}
        {unshared && (
          <div className="note unencryptable">
            {t('Couldn’t put it in your {cloud}: {error}', { cloud, error: unshared.error })}
            {unshared.access && own ? (
              <AllowAccess account={own} permission="uploads" onAllowed={() => shareAsLinks(unshared.files)} />
            ) : (
              <button className="link" onClick={() => shareAsLinks(unshared.files)}>
                {t('Try again')}
              </button>
            )}
          </div>
        )}
        {closed.length > 0 && (
          <div className="note unencryptable closed-documents">
            {closed.map((c) => (
              <span key={c.link}>
                {closedText(c)}{' '}
                <button className="link" onClick={() => void window.open(c.link, '_blank', 'noreferrer')}>
                  {t('Open it to share it')}
                </button>
              </span>
            ))}
          </div>
        )}
        {exposed && (
          <div className="note unencryptable exposed">
            {tn(exposed.addresses.size, '{n} person from {group} will see the others’ addresses.', '{n} people from {group} will see each other’s addresses.', { group: exposed.group.name })}
            <button className="link" onClick={moveToBcc}>
              {t('Move to Bcc')}
            </button>
            <button className="link" onClick={() => setExposureSettled(true)}>
              {t('Leave them')}
            </button>
          </div>
        )}
        {inside && <div className="note unencryptable">{t('Your organisation allows no links for anyone, so only its people can open them.')}</div>}
        {fileMenu && (
          <ContextMenu
            x={fileMenu.x}
            y={fileMenu.y}
            items={[
              { id: 'file-remove', label: t('Remove attachment'), group: '', run: () => setDraft((d) => ({ ...d, attachments: d.attachments.filter((_, j) => j !== fileMenu.at) })) },
              ...(canShare && !uploading.includes(draft.attachments[fileMenu.at])
                ? [{ id: 'file-share', label: t('Share as a link to your {cloud}', { cloud }), group: '', run: () => void shareAsLinks([draft.attachments[fileMenu.at]]) }]
                : []),
            ]}
            onClose={() => setFileMenu(null)}
          />
        )}
        {(addressError || error) && <div className="error">{addressError || error}</div>}
        {encrypting && unencryptable && !addressError && (
          <div className="note unencryptable">
            {unencryptable.problem}
            {own?.pgp && (
              <button className="link" onClick={lookForKeys}>
                {t('Look for their keys')}
              </button>
            )}
            <button className="link" onClick={toggleProtect}>
              {t('Protect it with a password instead')}
            </button>
          </div>
        )}
        {draft.encrypt && !canSign && (
          <div className="note unencryptable">
            {t('It won’t be encrypted: there is no certificate or key for {address}, so what it quotes goes out readable.', { address: fromAddress })}
          </div>
        )}
        {protecting && (
          <div className="protected">
            <FileLock size={15} />
            <div>
              <p>
                {tx('Its text and files go in files that open with {password}', { password: <strong className="password">{draft.protect!.password}</strong> })}
                <button className="link" onClick={copyPassword}>
                  {copied ? t('Copied') : t('Copy')}
                </button>
              </p>
              <p className="muted small">{t('Send the password another way, by text or call. Dispatch doesn’t keep it; your copy in Sent needs it too.')}</p>
            </div>
          </div>
        )}
        {encrypting && looked === 'looking' && <div className="note unencryptable">{t('Looking for their keys…')}</div>}
        {naming !== null && (
          <form className="ask" aria-label={t('Save as template')} onSubmit={(e) => (e.preventDefault(), saveTemplate(naming))}>
            <LayoutTemplate size={15} />
            <label className="template-name">
              <span>{t('Save as the template ;')}</span>
              <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder={t('name')} spellCheck={false} aria-label={t('Template name')} />
            </label>
            <span className="ask-actions">
              <span className="muted small">{tx('{key} to keep writing', { key: <kbd key="key">Esc</kbd> })}</span>
              <button className="primary" type="submit" disabled={!naming.trim()}>
                {t('Save')} <kbd>↵</kbd>
              </button>
            </span>
          </form>
        )}
        {asking?.nudge && <NudgeAsk nudge={asking.nudge} then={asking.then} onFix={fixNudge} onAnyway={anyway} />}
        {asking && !asking.nudge && (
          <div
            key={asking.about}
            className="ask"
            role="alertdialog"
            aria-label={
              asking.about === 'refused'
                ? t('Sending was refused')
                : asking.about === 'noreply'
                  ? t('No-reply address')
                : asking.about === 'attachment'
                  ? t('No attachment')
                  : asking.about === 'size'
                    ? t('Attachments too large')
                    : asking.about === 'documents'
                      ? t('Documents not shared')
                      : t('No subject')
            }
          >
            {asking.about === 'refused' ? (
              <ShieldOff size={15} />
            ) : asking.about === 'noreply' ? (
              <MailX size={15} />
            ) : asking.about === 'subject' ? (
              <TextCursorInput size={15} />
            ) : asking.about === 'documents' ? (
              <Link2 size={15} />
            ) : (
              <Paperclip size={15} />
            )}
            <span>
              {asking.about === 'refused'
                ? t('Exchange refused your last message from {address}: your organisation hadn’t let you send from it. If an admin has since, it goes.', { address: refused?.email ?? '' })
                : asking.about === 'noreply'
                ? tn(noReply.length, '{addresses} takes no replies.', '{addresses} take no replies.', { addresses: noReply.join(', ') })
                : asking.about === 'attachment'
                ? t('The message mentions an attachment, but nothing is attached.')
                : asking.about === 'size'
                  ? t('The attachments come to {size}, more than {limit}: it may come back undelivered.', { size: size(total), limit: size(limit) })
                  : asking.about === 'documents'
                    ? closed.map(closedText).join(' ')
                    : t('The message has no subject.')}
            </span>
            <span className="ask-actions">
              <span className="muted small">{tx('{key} to keep writing', { key: <kbd key="key">Esc</kbd> })}</span>
              {asking.about === 'size' ? (
                <>
                  <button className="ghost" onClick={removeLargest}>
                    <X size={15} /> {t('Remove the largest')}
                  </button>
                  {canShare && (
                    <button className="ghost" onClick={() => shareAsLinks()}>
                      <Link2 size={15} /> {tn(overLimit().length, 'Share it as a link', 'Share them as links')}
                    </button>
                  )}
                </>
              ) : asking.about === 'documents' ? (
                <button className="ghost" onClick={() => void window.open(closed[0].link, '_blank', 'noreferrer')}>
                  <SquareArrowOutUpRight size={15} /> {t('Open it to share it')}
                </button>
              ) : asking.about === 'refused' ? null : asking.about === 'noreply' ? (
                <button className="ghost" onClick={removeNoReply}>
                  <X size={15} /> {tn(noReply.length, 'Remove it', 'Remove them')}
                </button>
              ) : asking.about === 'attachment' ? (
                <button className="ghost" onClick={() => backTo('files')}>
                  <Paperclip size={15} /> {t('Add attachment')}
                </button>
              ) : (
                <button className="ghost" onClick={() => backTo('subject')}>
                  {t('Add subject')}
                </button>
              )}
              <button className="primary" autoFocus onClick={anyway}>
                {asking.then === 'send' ? t('Send anyway') : t('Send later anyway')} <kbd>↵</kbd>
              </button>
            </span>
          </div>
        )}
        <DictationStrip d={d} voice={voice} after={afterword && <Dictated words={afterword.words} onTidy={ai ? () => tidy() : undefined} />} onVoice={onVoice} onSetup={onVoiceSettings} />
        <div className="composer-foot" ref={spilling}>
          <button className="primary" onClick={() => send()}>
            {t('Send')} <kbd>{shown('⌘↵')}</kbd>
          </button>
          {onSendAndDone && <Action icon={<CheckCheck size={15} />} label={t('Send and mark done')} tip={t('Send, and mark the conversation done')} keys="⌥⌘↵" onClick={() => send(true)} />}
          <Action icon={<Clock size={15} />} label={t('Later')} tip={t('Send later')} keys="⇧⌘↵" onClick={later} />
          {draft.remind ? (
            <span className="reminder">
              <button className="ghost" onClick={() => setPicking('remind')} title={titled(t('Back in the inbox then, if nobody answers'), shown('⇧⌘H'))}>
                <BellRing size={15} /> {describe(new Date(draft.remind))}
              </button>
              <button className="icon small" aria-label={t('No reminder')} title={t('No reminder')} onClick={() => setDraft(({ remind, ...d }) => d)}>
                <X size={12} />
              </button>
            </span>
          ) : (
            <Action icon={<BellRing size={15} />} label={t('Remind')} tip={t('Remind me if nobody answers')} keys="⇧⌘H" onClick={() => setPicking('remind')} />
          )}
          <Action
            icon={<MailCheck size={15} />}
            label={t('Receipt')}
            keys="⇧⌘R"
            aria-pressed={Boolean(draft.receipt)}
            onClick={toggleReceipt}
            tip={draft.receipt ? t('Send it without asking for a read receipt') : t('Ask for a read receipt, which their mail app may send when they open it')}
          />
          <Action icon={<Paperclip size={15} />} label={t('Attach')} tip={t('Attach files')} onClick={() => files.current?.click()} />
          <input ref={files} type="file" multiple hidden onChange={(e) => attach(e.target.files)} />
          {bookingLink && (
            <Action icon={<CalendarClock size={15} />} label={t('Share availability')} tip={t('Share availability: a link to book a time with you')} onMouseDown={(e) => e.preventDefault()} onClick={() => setSharing(true)} />
          )}
          {keyHere && (
            <Action
              icon={<KeyRound size={15} />}
              label={t('Key')}
              aria-pressed={Boolean(attachedKey)}
              onClick={toggleKey}
              tip={attachedKey ? t('Take my public key off') : t('Attach my public key, for people whose apps don’t read it from the mail')}
            />
          )}
          {onSaveTemplate && (
            <Action icon={<LayoutTemplate size={15} />} label={t('Template')} tip={t('Save as template, to start other messages from with ;')} onClick={() => (setAsking(null), setNaming(''))} />
          )}
          {d.usable && (
            <Action
              icon={<Mic size={15} />}
              label={d.phase === 'idle' ? t('Dictate') : t('Stop dictating')}
              keys="⌘D"
              aria-pressed={d.phase !== 'idle'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={d.toggle}
            />
          )}
          {ai && <Action icon={<Sparkles size={15} />} label={t('Write with AI')} keys="⌘J" onMouseDown={(e) => e.preventDefault()} onClick={openWriting} />}
          {canSign && (
            <Action
              icon={signing ? <ShieldCheck size={15} /> : <ShieldOff size={15} />}
              label={signing ? t('Signed') : t('Unsigned')}
              keys="⇧⌘S"
              aria-pressed={signing}
              onClick={toggleSign}
              tip={signing ? t('Send it unsigned') : t('Sign it, so people can tell it is yours')}
            />
          )}
          <Action
            icon={<FileLock size={15} />}
            label={t('Password')}
            keys="⇧⌘L"
            aria-pressed={protecting}
            onClick={toggleProtect}
            tip={protecting ? t('Send it as it is') : t('Protect it with a password, for people encryption can’t reach')}
          />
          {canSign && (
            <Action
              icon={encrypting ? <Lock size={15} /> : <LockOpen size={15} />}
              label={encrypting ? t('Encrypted') : t('Not encrypted')}
              keys="⇧⌘E"
              aria-pressed={encrypting}
              onClick={toggleEncrypt}
              tip={encrypting ? t('Send it unencrypted') : t('Encrypt it, so only its recipients can read it')}
            />
          )}
          <More className="action composer-more" size={15} of={spilled} />
          <span className="spacer" />
          {(queued || status) && <span className="muted small">{queued ? (uploading.length ? t('Waiting for your {cloud}…', { cloud }) : t('Waiting for the attachments…')) : status}</span>}
          <Action icon={<Trash2 size={15} />} label={t('Discard')} tip={t('Discard the draft')} className="icon action" onClick={discard} />
        </div>
      </div>
      {picking && (
        <When
          title={picking === 'later' ? t('Send later') : t('Remind me if nobody answers by')}
          choices={picking === 'later' ? sendChoices() : remindChoices()}
          onPick={picking === 'later' ? sendLater : (at) => setDraft((d) => ({ ...d, remind: at.toISOString() }))}
          onClose={() => (setPicking(null), body.current?.focus())}
        />
      )}
      {sharing && (
        <Availability
          to={addressesIn(`${draft.to}, ${draft.cc ?? ''}`).filter(isAddress)}
          accountId={draft.accountId}
          onInsert={(text, link) => shareIn(text, link.id)}
          onClose={() => (setSharing(false), body.current?.focus())}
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
          onClose={() => (setDiscarding(false), body.current?.focus())}
        />
      )}
    </div>
  )
}

export type ComposerLayoutScope = {
  noReply: string[]
  removeNoReply: () => void
  windowed: boolean
  dropping: { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void | false; onDrop: (e: DragEvent) => void; }
  filesOver: boolean
  onKeyDown: (e: KeyboardEvent) => void
  draft: Draft
  onPopOut: ((draft: Draft) => void) | undefined
  popOut: () => Promise<void>
  close: () => Promise<void>
  senders: ({ name: string; email: string; source: 'account' | 'google' | 'manual'; account: Account; } | { name: string; email: string; account: Account; })[]
  senderKey: (accountId: string, email?: string) => string
  setSender: (e: React.ChangeEvent<HTMLSelectElement>) => void
  setAddress: (field: 'to' | 'cc' | 'bcc') => (value: string) => void
  initial: Draft
  copies: boolean
  setCopies: React.Dispatch<React.SetStateAction<boolean>>
  subject: React.RefObject<HTMLInputElement | null>
  set: (field: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => void
  spellcheck: boolean
  writing: Writing | null
  running: boolean
  writeError: string | null
  write: (instruction: string, given?: Writing | null, tidy?: boolean) => Promise<void>
  closeWriting: () => void
  voice: VoiceState | undefined
  findBar: "find" | "replace" | null
  findField: React.RefObject<HTMLInputElement | null>
  finding: { query: string; replacement: string; matchCase: boolean; }
  look: (change: Partial<{ query: string; replacement: string; matchCase: boolean; }>) => void
  onFindKey: (e: React.KeyboardEvent<HTMLInputElement>) => void
  replaced: number | null
  matches: Match[]
  match: number
  go: (step: 1 | -1) => void
  openFind: (bar: 'find' | 'replace') => void
  closeFind: () => void
  replaceField: React.RefObject<HTMLInputElement | null>
  replace: () => void
  replaceEvery: () => void
  body: React.RefObject<RichText | null>
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  d: ReturnType<typeof useDictation>
  notice: (area: RichText) => void
  onBodyKey: (e: globalThis.KeyboardEvent, area: RichText) => void
  found: { ranges: Match[]; current: number; } | null
  imageSrc: (src: string) => string | undefined
  documentName: (url: string) => Promise<string | null>
  files: React.RefObject<HTMLInputElement | null>
  setFilesOver: React.Dispatch<React.SetStateAction<boolean>>
  putIn: (list: FileList | File[], area: RichText) => Promise<void>
  setTyping: React.Dispatch<React.SetStateAction<Typing | null>>
  placed: React.RefObject<boolean>
  snippets: Snippet[]
  templates: TemplateInfo[]
  ai: boolean
  setShowQuote: React.Dispatch<React.SetStateAction<boolean>>
  showQuote: boolean
  /** A forward's mail as it shows, open, in place of the quote behind its button. */
  forwarded: string | null
  dark: ReturnType<typeof useDarkScheme>
  offered: Offer[]
  choice: number
  insert: (offer: Offer) => Promise<void> | undefined
  setChoice: React.Dispatch<React.SetStateAction<number>>
  arriving: string[]
  uploading: Attachment[]
  cloud: string
  setFileMenu: React.Dispatch<React.SetStateAction<{ x: number; y: number; at: number; } | null>>
  total: number
  tooLarge: boolean
  serverSaid: number | null | undefined
  fromAddress: string
  limit: number
  canShare: boolean
  shareAsLinks: (files?: Attachment[]) => Promise<void>
  overLimit: () => Attachment[]
  unshared: { error: string; access: boolean; files: Attachment[]; } | null
  own: Account | undefined
  closed: { link: string; name: string | null; people: string[]; }[]
  closedText: (c: ({ link: string; name: string | null; people: string[]; }[])[number]) => string
  exposed: { group: ContactGroup; addresses: Set<string>; } | undefined
  moveToBcc: () => void
  setExposureSettled: React.Dispatch<React.SetStateAction<boolean>>
  inside: boolean
  fileMenu: { x: number; y: number; at: number; } | null
  addressError: string
  error: string
  encrypting: boolean
  unencryptable: { problem: string; missing: string[]; } | null
  lookForKeys: () => Promise<void>
  toggleProtect: () => void
  canSign: boolean
  protecting: boolean
  copyPassword: () => Promise<void> | undefined
  copied: boolean
  looked: number | "looking"
  naming: string | null
  saveTemplate: (name: string) => Promise<void>
  setNaming: React.Dispatch<React.SetStateAction<string | null>>
  asking: Asking | null
  refused: Account | undefined
  removeLargest: () => void
  backTo: (where: 'body' | 'subject' | 'files') => void
  anyway: () => void
  fixNudge: () => void
  afterword: { words: number; start: number; end: number; } | null
  tidy: (done?: { start: number; end: number; } | null) => void
  onVoice: (voice: VoiceState) => void
  onVoiceSettings: (() => void) | undefined
  send: (done?: boolean) => void
  onSendAndDone: ((draft: Draft, saved: Promise<Saved | undefined>) => void) | undefined
  later: () => void
  setPicking: React.Dispatch<React.SetStateAction<"later" | "remind" | null>>
  toggleReceipt: () => void
  attach: (list: FileList | File[] | null) => Promise<void>
  bookingLink: string | null
  setSharing: React.Dispatch<React.SetStateAction<boolean>>
  keyHere: boolean
  attachedKey: Attachment | undefined
  toggleKey: () => Promise<void>
  onSaveTemplate: ((name: string, draft: Draft) => Promise<void>) | undefined
  setAsking: React.Dispatch<React.SetStateAction<Asking | null>>
  openWriting: () => void
  signing: boolean
  toggleSign: () => void | false
  toggleEncrypt: () => void | false
  queued: Queued | null
  status: string
  discard: () => Promise<void> | undefined
  picking: "later" | "remind" | null
  sendLater: (at: Date) => void
  sharing: boolean
  shareIn: (text: string, id: string) => void
  discarding: boolean
  discarded: () => Promise<void>
  setDiscarding: React.Dispatch<React.SetStateAction<boolean>>
}
