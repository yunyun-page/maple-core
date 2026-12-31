import { useState } from "react";

const SIZE_CLASSES = {
  md: "h-8 w-8 rounded-lg",
  inline: "h-4 w-4 rounded-[4px]",
} as const;

export function SkillIcon({
  url,
  size = "md",
}: {
  url?: string;
  size?: keyof typeof SIZE_CLASSES;
}) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) return null;

  const dimension = size === "inline" ? 16 : 32;
  return (
    <img
      src={url}
      alt=""
      width={dimension}
      height={dimension}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`${SIZE_CLASSES[size]} shrink-0 border border-[var(--line)] bg-[var(--bg-inset)] object-cover`}
    />
  );
}
