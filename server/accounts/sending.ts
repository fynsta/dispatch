export const defaultSendingAccountOf = <A extends { id: string }>(added: A[], chosen: string | undefined): A | undefined => added.find((a) => a.id === chosen) ?? added[0]
