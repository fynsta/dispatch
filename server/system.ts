/** How messages refer to this machine: "this Mac", or "this computer" on Windows and Linux. */
export const here = process.platform === 'darwin' ? 'this Mac' : 'this computer'
/** Replaces "Mac" with "computer" in English or German text off the Mac ("this Mac" to "this computer", "dieser Mac" to "dieser Computer"); same as `computer` in ui/src/platform.ts. */
export const computer = (text: string) =>
  process.platform === 'darwin' ? text : text.replace(/\b([Tt]his|another) Mac\b/g, '$1 computer').replace(/\b([Dd]iese[mnrs]?|[Ii]hre[mnrs]?|Ihr|andere[mnrs]?) Mac(s?)\b/g, '$1 Computer$2')
