import { Link2, MailX, Paperclip, ShieldOff, SquareArrowOutUpRight, TextCursorInput, X } from 'lucide-react'
import { browse } from '../browser'
import { listed, locale, t, tn } from '../i18n'
import { size } from '../../../server/text/sizes.ts'
import { AskBar, type AskRow } from './AskBar'
import { nudgeAsk } from './nudgeAsk'
import type { Asking, Concern, usePreSendQuestions } from './usePreSendQuestions'
import type { useComposerFiles } from './useComposerFiles'
import type { useClosedLinks } from './useClosedLinks'

type Props = {
  asking: Asking | null
  questions: ReturnType<typeof usePreSendQuestions>
  files: ReturnType<typeof useComposerFiles>
  links: ReturnType<typeof useClosedLinks>
  onAnyway: () => void
}

export function ComposerAsk({ asking, questions, files, links, onAnyway }: Props) {
  if (!asking) return null
  const rows = asking.concerns.map(({ about, nudge }) => (nudge ? nudgeAsk(nudge, questions.fixFor(nudge)) : rowAbout(about, questions, files, links)))
  return <AskBar key={asking.concerns.map(({ about }) => about).join()} rows={rows} then={asking.then} onAnyway={onAnyway} />
}

function rowAbout(about: Concern['about'], questions: Props['questions'], files: Props['files'], links: Props['links']): AskRow {
  const { refused, noReply, removeNoReply, removeLargest, backTo } = questions
  if (about === 'refused')
    return { label: t('Sending was refused'), icon: <ShieldOff size={15} />, text: t('Exchange refused your last message from {address}: your organization doesn’t let you send from it. If an admin has allowed it since, send anyway.', { address: refused?.email ?? '' }) }
  if (about === 'noreply')
    return {
      label: t('No-reply address'),
      icon: <MailX size={15} />,
      text: tn(noReply.length, '{addresses} takes no replies.', '{addresses} take no replies.', { addresses: listed(noReply) }),
      fixes: (
        <button className="ghost" onClick={removeNoReply}>
          <X size={15} /> {tn(noReply.length, 'Remove it', 'Remove them')}
        </button>
      ),
    }
  if (about === 'size')
    return {
      label: t('Attachments too large'),
      icon: <Paperclip size={15} />,
      text: t('The attachments come to {size}, more than {limit}: it may come back undelivered.', { size: size(files.total, { t, locale }), limit: size(files.limit, { t, locale }) }),
      fixes: (
        <>
          <button className="ghost" onClick={removeLargest}>
            <X size={15} /> {t('Remove the largest')}
          </button>
          {files.canShare && files.overLimit().length > 0 && (
            <button className="ghost" onClick={() => files.shareAsLinks()}>
              <Link2 size={15} /> {tn(files.overLimit().length, 'Share it as a link', 'Share them as links')}
            </button>
          )}
        </>
      ),
    }
  if (about === 'documents')
    return {
      label: t('Documents not shared'),
      icon: <Link2 size={15} />,
      text: links.notShared.map(links.closedText).join(' '),
      fixes: (
        <button className="ghost" onClick={() => browse(links.notShared[0].link)}>
          <SquareArrowOutUpRight size={15} /> {t('Open it to share it')}
        </button>
      ),
    }
  if (about === 'attachment')
    return {
      label: t('No attachment'),
      icon: <Paperclip size={15} />,
      text: t('The message mentions an attachment, but nothing is attached.'),
      fixes: (
        <button className="ghost" onClick={() => backTo('files')}>
          <Paperclip size={15} /> {t('Add attachment')}
        </button>
      ),
    }
  return {
    label: t('No subject'),
    icon: <TextCursorInput size={15} />,
    text: t('The message has no subject.'),
    fixes: (
      <button className="ghost" onClick={() => backTo('subject')}>
        {t('Add subject')}
      </button>
    ),
  }
}
