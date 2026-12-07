import { useMemo } from 'react'
import type { Account, Identity } from '../../../server/api/accounts.js'
import { inOrganisationOf } from '../../../server/net/hosts.ts'
import { ownAddressesOf, ownBy } from '../../../server/text/addresses.ts'

export function useOwnAddresses(accounts: Pick<Account, 'email'>[], identities: Record<string, Pick<Identity, 'email'>[]>) {
  return useMemo(() => {
    const own = ownAddressesOf(accounts, identities)
    return { isOwn: ownBy(own), inOwnOrganisation: inOrganisationOf(own) }
  }, [accounts, identities])
}
