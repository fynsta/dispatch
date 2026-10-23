import type { ReactNode } from 'react'
import { t, tx } from '../i18n'
import type { TourStep } from '../Tour'

/** A shortcut's key, as a tour's text shows it. */
type Kb = (id: string) => ReactNode

/**
 * The tour of the window, which the first account's inbox starts with: the list, a conversation, the toolbar and the
 * hints, with the keys as they are set; the last step offers to make Dispatch the mail app, where it isn't.
 */
export function windowTour({ kb, makeDefault }: { kb: Kb; makeDefault?: () => void }): TourStep[] {
  // Which row is selected, by its place in the list; -1 before the list has loaded and picked one.
  const selectedAt = () => [...document.querySelectorAll('.list .row')].findIndex((row) => row.hasAttribute('data-selected'))
  return [
    {
      target: '.list .row[data-selected]',
      title: t('Your inbox'),
      text: <>{tx('Press {next} and {previous} to go down and up the list. Try it now.', { next: kb('next'), previous: kb('previous') })}</>,
      optional: true,
      watch: () => {
        let from = selectedAt()
        return () => {
          const now = selectedAt()
          if (from < 0) from = now
          return now !== from
        }
      },
    },
    {
      target: '.list .row[data-selected]',
      title: t('Open a conversation'),
      text: <>{tx('Press {key}, or click it, to read it.', { key: kb('open') })}</>,
      optional: true,
      watch: () => () => Boolean(document.querySelector('.reader')),
    },
    {
      target: '.reader',
      title: t('Back to the list'),
      text: <>{tx('Press {key} to go back to the list.', { key: kb('back') })}</>,
      optional: true,
      watch: () => () => !document.querySelector('.reader'),
    },
    {
      // The toolbar's buttons are found by their names, in the language shown.
      target: `header button[aria-label="${t('Done')}"]`,
      title: t('Done with it'),
      text: <>{tx('{done} takes a conversation out of the inbox into Done. Nothing is deleted, and {undo} undoes it.', { done: kb('done'), undo: kb('undo') })}</>,
      optional: true,
    },
    { target: `header button[aria-label="${t('Compose')}"]`, title: t('Write'), text: <>{tx('{key} starts a new message, from anywhere.', { key: kb('compose') })}</> },
    {
      target: `header button[aria-label="${t('Commands')}"]`,
      title: t('Everything else'),
      text: <>{tx('{key} finds any command or folder by its name.', { key: kb('palette') })}</>,
      optional: true,
    },
    {
      target: '.hints',
      title: t('Keys at hand'),
      text: <>{tx('The keys worth knowing stay down here, and {key} lists every one.', { key: kb('shortcuts') })}</>,
      ...(makeDefault && { action: { label: t('Open mail links in Dispatch'), run: makeDefault } }),
    },
  ]
}

/**
 * The tour of AI: asking all the mail, a conversation's summary, writing and search, and where it is set up. With AI
 * ready, each step that asks for a key goes on once it is pressed; before, the steps say what AI would do, and the first
 * offers to set it up.
 */
export function aiTour({ kb, aiReady, setUp }: { kb: Kb; aiReady: boolean; setUp: () => void }): TourStep[] {
  const setUpAi = { label: t('Set up AI'), run: setUp }
  return [
    ...(!aiReady
      ? [
          {
            title: t('AI, with your own key'),
            text: <>{t('Write, summarize and ask about your mail with your own key or a model on this Mac. Only what you ask about is sent. Set it up first, or see what it does.')}</>,
            action: setUpAi,
          },
        ]
      : []),
    {
      target: '.list',
      title: t('Ask your mail'),
      text: <>{tx('In the list, {key} asks all your mail a question, like “when does my lease end?”. The answer names its sources.', { key: kb('ai') })}</>,
      optional: true,
    },
    ...(aiReady
      ? [
          {
            target: '.list .row[data-selected]',
            title: t('A conversation in three lines'),
            text: <>{tx('Open a conversation with {key} to sum it up.', { key: kb('open') })}</>,
            optional: true,
            watch: () => () => Boolean(document.querySelector('.reader')),
          },
          {
            target: '.reader',
            title: t('Sum it up'),
            text: <>{tx('Press {key}: what it is about, where it stands, and what is asked of you.', { key: kb('ai') })}</>,
            optional: true,
            watch: () => () => Boolean(document.querySelector('.ai-panel')),
          },
          {
            target: '.ai-panel',
            title: t('Ask about it'),
            text: <>{t('Ask about the conversation below the summary. Suggest tasks finds what it asks of you.')}</>,
            optional: true,
          },
        ]
      : [
          {
            target: '.list',
            title: t('A conversation in three lines'),
            text: <>{tx('In a conversation, {key} sums it up, and takes questions about it.', { key: kb('ai') })}</>,
            optional: true,
          },
        ]),
    {
      target: `header button[aria-label="${t('Compose')}"]`,
      title: t('Write with AI'),
      text: <>{tx('In a message, {key} writes from a line of what it should say, or rewrites what you wrote: shorter, friendlier, in German. You read it before it goes.', { key: kb('ai') })}</>,
    },
    {
      target: `header .search, header button[aria-label="${t('Search')}"]`,
      title: t('Search as you’d say it'),
      text: <>{tx('Search with {key}, then type ? and what you want: “? invoices from last spring with a PDF”.', { key: kb('search') })}</>,
      optional: true,
    },
    {
      target: `nav .item[title^="${t('Settings')}"]`,
      title: t('Settings → AI'),
      text: <>{t('The provider, its models, whose mail may be sent, and what this month has cost.')}</>,
      action: aiReady ? { label: t('AI settings'), run: setUpAi.run } : setUpAi,
    },
  ]
}
