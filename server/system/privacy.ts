const MAC_PRIVACY = 'x-apple.systempreferences:com.apple.preference.security?Privacy_'

const PANES: Record<'microphone' | 'recognition' | 'reminders', Partial<Record<NodeJS.Platform, string>>> = {
  microphone: { darwin: `${MAC_PRIVACY}Microphone`, win32: 'ms-settings:privacy-microphone' },
  recognition: { darwin: `${MAC_PRIVACY}SpeechRecognition`, win32: 'ms-settings:privacy-microphone' },
  reminders: { darwin: `${MAC_PRIVACY}Reminders` },
}

export const privacyPane = (what: keyof typeof PANES, platform = process.platform) => PANES[what][platform]
