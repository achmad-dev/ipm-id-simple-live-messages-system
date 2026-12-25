import { avatarColor, getInitials } from "../../lib/format";

export function Avatar({
  name,
  seed,
  size = "md",
}: {
  name: string;
  seed: string;
  size?: "sm" | "md";
}) {
  const sizeClass = size === "sm" ? "h-10 w-10 text-sm" : "h-11 w-11 text-sm";
  return (
    <div
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-full font-semibold text-[#111b21] select-none`}
      style={{ backgroundColor: avatarColor(seed) }}
      aria-hidden="true"
    >
      {getInitials(name)}
    </div>
  );
}
