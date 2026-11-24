import { describe, expect, it } from 'vitest'
import { privacyPane } from './privacy.ts'

describe('privacyPane', () => {
  it('opens speech recognition’s own pane only on a Mac', () => {
    expect(privacyPane('recognition', 'darwin')).toContain('Privacy_SpeechRecognition')
    expect(privacyPane('recognition', 'win32')).toBe('ms-settings:privacy-microphone')
    expect(privacyPane('microphone', 'linux')).toBeUndefined()
  })
})
