import { BellRing, CalendarClock, CheckCheck, Clock, FileLock, KeyRound, LayoutTemplate, Lock, LockOpen, MailCheck, Mic, Paperclip, ShieldCheck, ShieldOff, Sparkles, Trash2, X } from 'lucide-react'
import type * as React from 'react'
import { Action, type ActionProps } from '../components/Action'
import { More, spilled, spilling } from '../components/More'
import { t } from '../i18n'
import { shown, titled } from '../keys'
import { describe } from '../times'
import { COMPOSING } from '../../../server/keys.ts'
import type { useDictation } from '../voice/Dictation'
import type { useComposerFiles } from './useComposerFiles'
import type { useMessageSecurity } from './useMessageSecurity'
import type { Draft } from '../../../server/api/compose.js'

/** A button below the message, which moves into the ⋯ menu when space runs out. */
const Spills = (props: ActionProps) => <Action className="action spills" {...props} />

type Props = {
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  files: ReturnType<typeof useComposerFiles>
  security: ReturnType<typeof useMessageSecurity>
  d: ReturnType<typeof useDictation>
  /** Send; with `done`, also mark the conversation answered done. */
  onSend: (done?: boolean) => void
  /** Present for replies and forwards of a conversation that can be marked done. */
  sendsAndDone: boolean
  onLater: () => void
  onPick: (what: 'later' | 'remind') => void
  onReceipt: () => void
  /** Present once the user has a booking link to share. */
  onShare?: () => void
  /** Present where templates can be saved. */
  onTemplate?: () => void
  /** Present when Write with AI is available. */
  onWrite?: () => void
  /** What the composer is waiting for or has done, beside Discard. */
  status: string
  onDiscard: () => void
}

/** The buttons below the message: Send first, the rest spilling into ⋯ as room runs out, Discard last. */
export function ComposerFoot({ draft, setDraft, files, security, d, onSend, sendsAndDone, onLater, onPick, onReceipt, onShare, onTemplate, onWrite, status, onDiscard }: Props) {
  const { keyHere, attachedKey, toggleKey, canSign, signing, toggleSign, protecting, toggleProtect, encrypting, toggleEncrypt } = security
  return (
    <div className="composer-foot" ref={spilling}>
      <button className="primary" onClick={() => onSend()}>
        {t('Send')} <kbd>{shown(COMPOSING.send)}</kbd>
      </button>
      {sendsAndDone && <Spills icon={<CheckCheck size={15} />} label={t('Send and mark done')} tip={t('Send, and mark the conversation done')} keys={COMPOSING['send-done']} onClick={() => onSend(true)} />}
      <Spills icon={<Clock size={15} />} label={t('Later')} tip={t('Send later')} keys={COMPOSING['send-later']} onClick={onLater} />
      {draft.remind ? (
        <span className="reminder">
          <button className="ghost" onClick={() => onPick('remind')} title={titled(t('Back in the inbox then, if nobody answers'), shown(COMPOSING.remind))}>
            <BellRing size={15} /> {describe(new Date(draft.remind))}
          </button>
          <Action className="small" icon={<X size={12} />} label={t('No reminder')} onClick={() => setDraft(({ remind, ...rest }) => rest)} />
        </span>
      ) : (
        <Spills icon={<BellRing size={15} />} label={t('Remind')} tip={t('Remind me if nobody answers')} keys={COMPOSING.remind} onClick={() => onPick('remind')} />
      )}
      <Spills
        icon={<MailCheck size={15} />}
        label={t('Receipt')}
        keys={COMPOSING.receipt}
        aria-pressed={Boolean(draft.receipt)}
        onClick={onReceipt}
        tip={draft.receipt ? t('Send it without asking for a read receipt') : t('Ask for a read receipt, which their mail app may send when they open it')}
      />
      <Spills icon={<Paperclip size={15} />} label={t('Attach')} tip={t('Attach files')} onClick={() => files.files.current?.click()} />
      <input ref={files.files} type="file" multiple hidden onChange={(e) => files.attach(e.target.files)} />
      {onShare && <Spills icon={<CalendarClock size={15} />} label={t('Share availability')} tip={t('Share availability: a link to book a time with you')} onMouseDown={(e) => e.preventDefault()} onClick={onShare} />}
      {keyHere && (
        <Spills
          icon={<KeyRound size={15} />}
          label={t('Key')}
          aria-pressed={Boolean(attachedKey)}
          onClick={toggleKey}
          tip={attachedKey ? t('Take my public key off') : t('Attach my public key, for people whose apps don’t read it from the mail')}
        />
      )}
      {onTemplate && <Spills icon={<LayoutTemplate size={15} />} label={t('Template')} tip={t('Save as template, to start other messages from with ;')} onClick={onTemplate} />}
      {d.usable && (
        <Spills
          icon={<Mic size={15} />}
          label={d.phase === 'idle' ? t('Dictate') : t('Stop dictating')}
          keys={COMPOSING.dictate}
          aria-pressed={d.phase !== 'idle'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={d.toggle}
        />
      )}
      {onWrite && <Spills icon={<Sparkles size={15} />} label={t('Write with AI')} keys={COMPOSING.ai} onMouseDown={(e) => e.preventDefault()} onClick={onWrite} />}
      {canSign && (
        <Spills
          icon={signing ? <ShieldCheck size={15} /> : <ShieldOff size={15} />}
          label={signing ? t('Signed') : t('Unsigned')}
          keys={COMPOSING.sign}
          aria-pressed={signing}
          onClick={toggleSign}
          tip={signing ? t('Send it unsigned') : t('Sign it, so people can tell it is yours')}
        />
      )}
      <Spills
        icon={<FileLock size={15} />}
        label={t('Password')}
        keys={COMPOSING.protect}
        aria-pressed={protecting}
        onClick={toggleProtect}
        tip={protecting ? t('Send it as it is') : t('Protect it with a password, for people encryption can’t reach')}
      />
      {canSign && (
        <Spills
          icon={encrypting ? <Lock size={15} /> : <LockOpen size={15} />}
          label={encrypting ? t('Encrypted') : t('Not encrypted')}
          keys={COMPOSING.encrypt}
          aria-pressed={encrypting}
          onClick={toggleEncrypt}
          tip={encrypting ? t('Send it unencrypted') : t('Encrypt it, so only its recipients can read it')}
        />
      )}
      <More className="action composer-more" size={15} of={spilled} />
      <span className="spacer" />
      {status && <span className="muted small">{status}</span>}
      <Action icon={<Trash2 size={15} />} label={t('Discard')} tip={t('Discard the draft')} className="action" onClick={onDiscard} />
    </div>
  )
}
