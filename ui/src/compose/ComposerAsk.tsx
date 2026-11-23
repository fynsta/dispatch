import { Link2, MailX, Paperclip, ShieldOff, SquareArrowOutUpRight, TextCursorInput, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { browse } from '../browser'
import { t, tn } from '../i18n'
import { size } from '../sizes'
import { AskBar } from './AskBar'
import { NudgeAsk } from './NudgeAsk'
import type { Asking, usePreSendQuestions } from './usePreSendQuestions'
import type { useComposerFiles } from './useComposerFiles'
import type { useClosedLinks } from './useClosedLinks'

type Props = {
  asking: Asking | null
  questions: ReturnType<typeof usePreSendQuestions>
  files: ReturnType<typeof useComposerFiles>
  links: ReturnType<typeof useClosedLinks>
  onAnyway: () => void
}

type Bar = { label: string; icon: ReactNode; text: ReactNode; children?: ReactNode }

/** The question asked before the message goes, with the buttons that fix what it asks about. */
export function ComposerAsk({ asking, questions, files, links, onAnyway }: Props) {
  if (!asking) return null
  if (asking.nudge) return <NudgeAsk key={asking.about} nudge={asking.nudge} then={asking.then} onFix={questions.fixNudge} onAnyway={onAnyway} />
  return <AskBar key={asking.about} {...barAbout(asking.about, questions, files, links)} then={asking.then} onAnyway={onAnyway} />
}

/** What the bar says about a question other than the recipients', and the buttons that fix it. */
function barAbout(about: Asking['about'], questions: Props['questions'], files: Props['files'], links: Props['links']): Bar {
  const { refused, noReply, removeNoReply, removeLargest, backTo } = questions
  if (about === 'refused')
    return { label: t('Sending was refused'), icon: <ShieldOff size={15} />, text: t('Exchange refused your last message from {address}: your organisation hadn’t let you send from it. If an admin has since, it goes.', { address: refused?.email ?? '' }) }
  if (about === 'noreply')
    return {
      label: t('No-reply address'),
      icon: <MailX size={15} />,
      text: tn(noReply.length, '{addresses} takes no replies.', '{addresses} take no replies.', { addresses: noReply.join(', ') }),
      children: (
        <button className="ghost" onClick={removeNoReply}>
          <X size={15} /> {tn(noReply.length, 'Remove it', 'Remove them')}
        </button>
      ),
    }
  if (about === 'size')
    return {
      label: t('Attachments too large'),
      icon: <Paperclip size={15} />,
      text: t('The attachments come to {size}, more than {limit}: it may come back undelivered.', { size: size(files.total), limit: size(files.limit) }),
      children: (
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
      children: (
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
      children: (
        <button className="ghost" onClick={() => backTo('files')}>
          <Paperclip size={15} /> {t('Add attachment')}
        </button>
      ),
    }
  return {
    label: t('No subject'),
    icon: <TextCursorInput size={15} />,
    text: t('The message has no subject.'),
    children: (
      <button className="ghost" onClick={() => backTo('subject')}>
        {t('Add subject')}
      </button>
    ),
  }
}
