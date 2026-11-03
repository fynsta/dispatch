/**
 * The warnings a message still has once the user has answered them: none where its warning was dismissed, and from a
 * trusted sender only `whenTrusted` (failed authentication, a doubtful forwarded message). Links listed as phishing are
 * not among them: whatever the user said, those stay.
 */
export function standingWarnings<Link>(
  message: { messageId?: string | null; sender: string; hints: string[]; whenTrusted: string[]; deceptive: Link[] },
  { dismissedWarnings = [], trustedSenders = [] }: { dismissedWarnings?: string[]; trustedSenders?: string[] },
): { hints: string[]; deceptive: Link[] } {
  if (message.messageId && dismissedWarnings.includes(message.messageId)) return { hints: [], deceptive: [] }
  if (message.sender && trustedSenders.includes(message.sender)) return { hints: message.whenTrusted, deceptive: [] }
  return { hints: message.hints, deceptive: message.deceptive }
}
