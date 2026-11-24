export function standingWarnings<Link>(
  message: { messageId?: string | null; sender: string; hints: string[]; whenTrusted: string[]; deceptive: Link[] },
  { dismissedWarnings = [], trustedSenders = [] }: { dismissedWarnings?: string[]; trustedSenders?: string[] },
): { hints: string[]; deceptive: Link[] } {
  if (message.messageId && dismissedWarnings.includes(message.messageId)) return { hints: [], deceptive: [] }
  if (message.sender && trustedSenders.includes(message.sender)) return { hints: message.whenTrusted, deceptive: [] }
  return { hints: message.hints, deceptive: message.deceptive }
}
