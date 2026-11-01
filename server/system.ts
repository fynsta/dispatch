/** The computer, as messages say it: "this Mac", or "this computer" on Windows and Linux. */
export const here = process.platform === 'darwin' ? 'this Mac' : 'this computer'
/**
 * Text that names this Mac, in English or German, naming this computer off the Mac, as `computer` in ui/src/platform.ts
 * does: "this Mac" is "this computer", and "dieser Mac" "dieser Computer", whose article is the same.
 */
export const computer = (text: string) =>
  process.platform === 'darwin' ? text : text.replace(/\b([Tt]his|another) Mac\b/g, '$1 computer').replace(/\b([Dd]iese[mnrs]?|[Ii]hre[mnrs]?|Ihr|andere[mnrs]?) Mac(s?)\b/g, '$1 Computer$2')
