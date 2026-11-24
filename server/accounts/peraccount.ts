import * as log from '../log.ts'

export function perAccount<A extends { id: string; email?: string }>(what: string, accounts: A[], work: (account: A) => Promise<any>): Promise<any[]> {
  return Promise.all(
    accounts.map(async (account) => {
      const key = `${what} ${account.id}`
      try {
        const result = await work(account)
        log.workingAgain(key, what, { account: account.id })
        return result
      } catch (error) {
        log.failing(key, `${what}: failed`, { account: account.id, error })
        return { accountId: account.id, email: account.email, error: (error as Error).message }
      }
    }),
  )
}
