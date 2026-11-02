// Registry of cleanup steps run when an account is removed. Each module registers its own, so removeAccount and
// startServer's forgetAccount need not know them.

const steps: ((accountId: string) => void)[] = []

export const onForget = (step: (accountId: string) => void) => void steps.push(step)

/** Runs every registered step for the account. */
export const forgetKept = (accountId: string) => steps.forEach((step) => step(accountId))
