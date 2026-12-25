export function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#00a884] px-1.5 text-[11px] font-bold leading-none text-[#111b21]">
      {count > 99 ? "99+" : count}
    </span>
  );
}
