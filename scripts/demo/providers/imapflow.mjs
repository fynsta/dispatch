// Stands in for imapflow in the providers' demo: the client talks to test/fake-imap.ts's hosts in memory.
import { FakeImapFlow } from '../../../test/fake-imap.ts'

export class ImapFlow extends FakeImapFlow {}
