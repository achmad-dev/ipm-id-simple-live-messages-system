import { IconX } from "../atoms/Icons";

export function AttachmentPreview({
  file,
  previewUrl,
  onRemove,
}: {
  file: File;
  previewUrl: string;
  onRemove: () => void;
}) {
  return (
    <div className="flex items-center gap-3 border-t border-[#222d34] bg-[#182229] px-4 py-2">
      <img
        src={previewUrl}
        alt="Selected attachment preview"
        className="h-12 w-12 rounded-md object-cover"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-[#e9edef]">{file.name}</p>
        <p className="text-[11px] text-[#8696a0]">{(file.size / 1024).toFixed(1)} KB</p>
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label="Remove attachment"
        className="rounded-full p-1.5 text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]"
      >
        <IconX className="h-4 w-4" />
      </button>
    </div>
  );
}
