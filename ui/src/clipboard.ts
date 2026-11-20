/** Puts `text` on the clipboard; resolves to whether that worked. */
export const toClipboard = (text: string): Promise<boolean> =>
  navigator.clipboard?.writeText(text).then(
    () => true,
    () => false,
  ) ?? Promise.resolve(false)
