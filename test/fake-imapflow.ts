import * as imapflow from 'imapflow'
import { FakeImapFlow } from './fake-imap.ts'
import { standIn } from './stand-in.ts'

export const standInImapFlow = () => standIn(imapflow, { ImapFlow: function (...args) { return new FakeImapFlow(...args) } })
