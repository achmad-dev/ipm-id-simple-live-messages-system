import { IconSearch } from "../atoms/Icons";

export function SearchBar({
  value,
  onChange,
  placeholder = "Search users by name or phone",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="border-b border-[#222d34] px-3 py-2">
      <div className="flex items-center gap-3 rounded-lg bg-[#202c33] px-3 py-2">
        <IconSearch className="h-4 w-4 shrink-0 text-[#8696a0]" />
        <input
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-label="Search users"
          className="w-full bg-transparent text-sm text-[#e9edef] placeholder-[#8696a0] focus:outline-none"
        />
      </div>
    </div>
  );
}
