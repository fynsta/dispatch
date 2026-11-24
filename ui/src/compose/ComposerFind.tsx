import { FindBar } from '../components/FindBar'
import { Kbd } from '../components/Kbd'
import { t, tn } from '../i18n'
import { shown } from '../keys'
import { COMPOSING } from '../../../server/keys.ts'
import type { useFind } from './useFind'

/** Find, and find and replace, in the message's text, while ⌘F or ⌥⌘F has it open. */
export function ComposerFind({ find, spellcheck, running }: { find: ReturnType<typeof useFind>; spellcheck: boolean; running: boolean }) {
  if (!find.findBar) return null
  return (
    <FindBar
      field={find.findField}
      label={find.findBar === 'replace' ? t('Find and replace') : t('Find')}
      placeholder={t('Find in the message')}
      query={find.finding.query}
      matchCase={find.finding.matchCase}
      count={find.matches.length}
      at={find.match}
      status={find.replaced === null ? undefined : tn(find.replaced, 'Replaced one', 'Replaced {n}', { n: find.replaced })}
      onQuery={(query) => find.look({ query })}
      onMatchCase={(matchCase) => find.look({ matchCase })}
      onGo={find.go}
      onClose={find.closeFind}
      actions={
        find.findBar === 'find' && (
          <button className="ghost small" onClick={() => find.openFind('replace')} title={shown(COMPOSING.replace)}>
            {t('Replace')}
          </button>
        )
      }
    >
      {find.findBar === 'replace' && (
        <div className="find-replace">
          <input ref={find.replaceField} value={find.finding.replacement} onChange={(e) => find.look({ replacement: e.target.value })} onKeyDown={find.onReplaceKey} placeholder={t('Replace with')} aria-label={t('Replace with')} spellCheck={spellcheck} />
          <button className="ghost small" disabled={find.match < 0 || running} onClick={find.replace}>
            {t('Replace')} <kbd>↵</kbd>
          </button>
          <button className="ghost small" disabled={!find.matches.length || running} onClick={find.replaceEvery}>
            {t('Replace all')} <Kbd keys="⌥↵" />
          </button>
        </div>
      )}
    </FindBar>
  )
}
