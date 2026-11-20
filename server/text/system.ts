// The window imports `offMac`, where there is no `process`.
const onMac = globalThis.process?.platform === 'darwin'

/** How messages refer to this machine: "this Mac", or "this computer" on Windows and Linux. */
export const here = onMac ? 'this Mac' : 'this computer'

/** English or German text with "Mac" as "computer": "this Mac" as "this computer", "dieser Mac" as "dieser Computer". */
export const offMac = (text: string) =>
  text.replace(/\b([Tt]his|another) Mac\b/g, '$1 computer').replace(/\b([Dd]iese[mnrs]?|[Ii]hre[mnrs]?|Ihr|andere[mnrs]?) Mac(s?)\b/g, '$1 Computer$2')

/** `text` as the server says it here: off the Mac, with "computer" for "Mac". */
export const computer = (text: string) => (onMac ? text : offMac(text))
