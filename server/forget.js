// What goes of an account as it is removed, said by each module that keeps something by its ID, so removing one needs to
// know none of them (see removeAccount and startServer's forgetAccount).

/** @type {((accountId: string) => void)[]} */
const steps = []

/** Adds what goes of an account as it is removed: `step` is given its ID. */
export const onForget = (step) => void steps.push(step)

/** Takes away what each module keeps by the account's ID. */
export const forgetKept = (accountId) => steps.forEach((step) => step(accountId))
