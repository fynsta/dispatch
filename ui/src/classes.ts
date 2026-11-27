export const classes = (...names: (string | false | null | undefined | 0)[]) => names.filter(Boolean).join(' ')
