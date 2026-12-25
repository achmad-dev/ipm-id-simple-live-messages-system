export type MessageStatus = "queued" | "processing" | "sent" | "failed";
const allowed: Record<MessageStatus, ReadonlySet<MessageStatus>> = {
  queued: new Set(["processing", "failed"]), processing: new Set(["sent", "failed"]), sent: new Set(), failed: new Set(),
};
export const canTransition = (from: MessageStatus, to: MessageStatus): boolean => allowed[from].has(to);
