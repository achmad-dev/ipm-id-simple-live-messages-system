import { IconX } from "../atoms/Icons";

export function NoticeBanner({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  if (!message) return null;
  return (
    <div className="flex items-center justify-between gap-2 bg-[#2a3942] px-4 py-2 text-xs text-[#f899a4]">
      <span className="truncate">{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notice"
        className="rounded p-0.5 text-[#aebac1] hover:text-[#e9edef]"
      >
        <IconX className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
