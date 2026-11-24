const onMac = globalThis.process?.platform === 'darwin'

export const here = onMac ? 'this Mac' : 'this computer'

export const offMac = (text: string) =>
  text.replace(/\b([Tt]his|another) Mac\b/g, '$1 computer').replace(/\b([Dd]iese[mnrs]?|[Ii]hre[mnrs]?|Ihr|andere[mnrs]?) Mac(s?)\b/g, '$1 Computer$2')

export const computer = (text: string) => (onMac ? text : offMac(text))
