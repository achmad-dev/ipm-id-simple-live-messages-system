import { StatusTick } from "../atoms/Icons";
import { apiUrl } from "../../lib/config";
import { formatTime } from "../../lib/format";
import type { Message } from "../../types/chat";

export function MessageBubble({
  message,
  isMine,
}: {
  message: Message;
  isMine: boolean;
}) {
  const imageSrc = message.attachment_url
    ? `${apiUrl}${message.attachment_url}`
    : message.attachment_data;

  return (
    <div className={`flex ${isMine ? "justify-end" : "justify-start"}`}>
      <article
        className={`${
          isMine ? "wa-bubble-out mr-2" : "wa-bubble-in ml-2"
        } max-w-[85%] px-3 py-2 shadow-sm sm:max-w-[70%] md:max-w-[65%]`}
      >
        {imageSrc && (
          <img
            src={imageSrc}
            crossOrigin={message.attachment_url ? "use-credentials" : undefined}
            alt="Message attachment"
            className="mb-1.5 max-h-72 w-full rounded-md bg-[#111b21]/50 object-contain"
          />
        )}
        <div className="flex flex-wrap items-end justify-end gap-x-3 gap-y-0.5">
          <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[14.2px] leading-[1.35]">
            {message.plaintext ?? "Encrypted message"}
          </p>
          <span className="flex shrink-0 items-center gap-1 text-[11px] leading-none text-[#ffffff99]">
            <span>{formatTime(message.created_at)}</span>
            {isMine && <StatusTick status={message.status} />}
          </span>
        </div>
        {isMine && message.status === "failed" && (
          <p className="mt-1 text-[11px] text-[#f899a4]">Delivery failed</p>
        )}
      </article>
    </div>
  );
}
