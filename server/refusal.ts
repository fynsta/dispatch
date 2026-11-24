export const refusal = <M extends object = {}>(status: number, message: string, more?: M) => Object.assign(new Error(message), { status, more }, more)
