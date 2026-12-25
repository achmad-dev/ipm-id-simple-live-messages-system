export const messageStatuses = ["queued", "processing", "sent", "failed"] as const;
export type MessageStatus = (typeof messageStatuses)[number];

const transitions: Record<MessageStatus, ReadonlySet<MessageStatus>> = {
  queued: new Set(["processing", "failed"]),
  processing: new Set(["sent", "failed"]),
  sent: new Set(),
  failed: new Set(),
};

export function canTransition(from: MessageStatus, to: MessageStatus): boolean {
  return transitions[from].has(to);
}
