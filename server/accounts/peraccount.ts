import * as log from '../log.ts'

/**
 * Runs `work` for every account, or source, at once; one that fails reports its error and leaves the others' results.
 * The UI asks again every minute, so an account that keeps failing the same way is logged when it starts and when it stops.
 * Each result is what `work` gave, or `{ accountId, email, error }`.
 */
export function perAccount<A extends { id: string; email?: string }>(what: string, accounts: A[], work: (account: A) => Promise<any>): Promise<any[]> {
  return Promise.all(
    accounts.map(async (account) => {
      const key = `${what} ${account.id}`
      try {
        const result = await work(account)
        if (log.recovered(key)) log.info(`${what}: working again`, { account: account.id })
        return result
      } catch (e) {
        log.failing(key, `${what}: failed`, { account: account.id, error: e })
        return { accountId: account.id, email: account.email, error: (e as Error).message }
      }
    }),
  )
}
