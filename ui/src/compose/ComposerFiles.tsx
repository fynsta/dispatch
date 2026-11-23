import { AllowAccess } from '../settings/Access'
import { AddedFileCard } from '../components/FileCard'
import { t, tn } from '../i18n'
import { size } from '../sizes'
import { isPicture } from '../../../server/mail/filekinds.ts'
import { filesOf } from './largest'
import type { useComposerFiles } from './useComposerFiles'
import type { Account } from '../../../server/api/accounts.js'
import type { Draft } from '../../../server/api/compose.js'

type Props = {
  draft: Draft
  files: ReturnType<typeof useComposerFiles>
  /** The account it is sent from, which may be asked to allow uploads. */
  account: Account | undefined
  fromAddress: string
}

/** The message's files as cards with how much of the limit they take, and what to do when they are too large to send. */
export function ComposerFiles({ draft, files, account, fromAddress }: Props) {
  const { arriving, uploading, cloud, removeFile, openFileMenu, total, limit, tooLarge, serverSaid, canShare, overLimit, shareAsLinks, unshared, fileMenu } = files
  const offerLinks = canShare && !uploading.length && overLimit().length > 0
  return (
    <>
      {(filesOf(draft.attachments).length > 0 || arriving.length > 0) && (
        <div className="files">
          {arriving.map((name, i) => (
            <AddedFileCard key={`arriving ${i}`} file={{ filename: name, contentType: '', size: 0 }} busy={t('Attaching…')} />
          ))}
          {draft.attachments.map(
            (a, i) =>
              !a.cid && (
                <AddedFileCard
                  key={i}
                  file={a}
                  picture={isPicture(a.contentType) ? `data:${a.contentType};base64,${a.content}` : undefined}
                  busy={uploading.includes(a) ? t('Putting it in your {cloud}…', { cloud }) : undefined}
                  onRemove={() => removeFile(i)}
                  onContextMenu={(e) => openFileMenu(e, i)}
                />
              ),
          )}
          {total > 0 && (
            <span className={tooLarge ? 'files-total over' : 'files-total'}>
              {t('{size} of {limit}', { size: size(total), limit: size(limit) })}
              <span className="files-meter" role="meter" aria-label={t('Size of the attachments')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((100 * Math.min(total, limit)) / limit)}>
                <span style={{ width: `${(100 * Math.min(total, limit)) / limit}%` }} />
              </span>
            </span>
          )}
        </div>
      )}
      {tooLarge && (
        <div className="note unencryptable too-large">
          {serverSaid
            ? t('The attachments come to {size}, more than {account} can send: up to {limit}.', { size: size(total), account: fromAddress, limit: size(limit) })
            : t('The attachments come to {size}; most mail servers take up to {limit}.', { size: size(total), limit: size(limit) })}{' '}
          {canShare ? t('Remove some, or share them as links to your {cloud}.', { cloud }) : t('Remove some, or share them as a link.')}
          {offerLinks && (
            <button className="link" onClick={() => shareAsLinks()}>
              {tn(overLimit().length, 'Share it as a link', 'Share them as links')}
            </button>
          )}
        </div>
      )}
      {unshared && (
        <div className="note unencryptable">
          {t('Couldn’t put it in your {cloud}: {error}', { cloud, error: unshared.error.message })}
          {unshared.error.access && account ? (
            <AllowAccess account={account} permission={unshared.error.permission} onAllowed={() => shareAsLinks(unshared.files)} />
          ) : (
            <button className="link" onClick={() => shareAsLinks(unshared.files)}>
              {t('Try again')}
            </button>
          )}
        </div>
      )}
      {fileMenu}
    </>
  )
}
