import type { ReactNode } from "react";

export function ChatLayout({
  hasSelectedChat,
  sidebar,
  content,
}: {
  hasSelectedChat: boolean;
  sidebar: ReactNode;
  content: ReactNode;
}) {
  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[#111b21] text-[#e9edef]">
      <aside
        className={`${
          hasSelectedChat ? "hidden md:flex" : "flex"
        } w-full shrink-0 flex-col border-r border-[#222d34] bg-[#111b21] md:w-[340px] lg:w-[380px]`}
      >
        {sidebar}
      </aside>
      <section
        className={`${
          hasSelectedChat ? "flex" : "hidden md:flex"
        } min-w-0 flex-1 flex-col bg-[#0b141a]`}
      >
        {content}
      </section>
    </div>
  );
}
