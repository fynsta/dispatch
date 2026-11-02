import * as log from '../log.ts'

/**
 * Runs `work` for every account (or source) concurrently; a failure becomes `{ accountId, email, error }` without
 * affecting the other results. The UI re-requests every minute, so an account that keeps failing the same way is logged
 * only when it starts failing and when it recovers.
 */
export function perAccount<A extends { id: string; email?: string }>(what: string, accounts: A[], work: (account: A) => Promise<any>): Promise<any[]> {
  return Promise.all(
    accounts.map(async (account) => {
      const key = `${what} ${account.id}`
      try {
        const result = await work(account)
        if (log.recovered(key)) log.info(`${what}: working again`, { account: account.id })
        return result
      } catch (error) {
        log.failing(key, `${what}: failed`, { account: account.id, error })
        return { accountId: account.id, email: account.email, error: (error as Error).message }
      }
    }),
  )
}
