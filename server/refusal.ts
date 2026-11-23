/**
 * An error a route answers with `status` and `message` (index.ts maps a thrown `status`), with `more` for the window.
 */
export const refusal = <M extends object = {}>(status: number, message: string, more?: M) => Object.assign(new Error(message), { status, more }, more)
