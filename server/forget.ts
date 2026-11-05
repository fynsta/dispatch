// Registries of what each module does for an account, so removeAccount, the routes and startServer need not know them:
// `onForget` when the account is removed, and `onSignedInAgain` when it is signed in anew (added again with its password,
// signed in to Google or Microsoft again, handed over by a linked Mac), which may change its servers or what it allows.

type Step = (accountId: string) => unknown

const forgetting: Step[] = []
const renewing: Step[] = []

export const onForget = (step: Step) => void forgetting.push(step)
export const onSignedInAgain = (step: Step) => void renewing.push(step)

/** Starts every step at once, so those that need not wait are done when this returns; resolves once the last is. */
const runAll = async (steps: Step[], accountId: string) => void (await Promise.all(steps.map((step) => step(accountId))))

export const forgetKept = (accountId: string) => runAll(forgetting, accountId)
export const signedInAgain = (accountId: string) => runAll(renewing, accountId)
