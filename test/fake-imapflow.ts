// Kept apart from fake-imap.ts, which the providers' demo loads in Node without vitest, and as imapflow itself.
import * as imapflow from 'imapflow'
import { FakeImapFlow } from './fake-imap.ts'
import { standIn } from './stand-in.ts'

/**
 * Has every ImapFlow the mail modules make talk to fake-imap.ts's hosts, once the test spies on imapflow
 * (`vi.mock('imapflow', { spy: true })`). A class stands in only through a function that builds it.
 */
export const standInImapFlow = () => standIn(imapflow, { ImapFlow: function (...args) { return new FakeImapFlow(...args) } })
