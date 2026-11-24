type Step = (accountId: string) => unknown

const forgetting: Step[] = []
const renewing: Step[] = []

export const onForget = (step: Step) => void forgetting.push(step)
export const onSignedInAgain = (step: Step) => void renewing.push(step)

const runAll = async (steps: Step[], accountId: string) => void (await Promise.all(steps.map((step) => step(accountId))))

export const forgetKept = (accountId: string) => runAll(forgetting, accountId)
export const signedInAgain = (accountId: string) => runAll(renewing, accountId)
