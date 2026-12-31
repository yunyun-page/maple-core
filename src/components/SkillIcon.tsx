import { useState } from "react";

export function SkillIcon({ url }: { url?: string }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) return null;

  return (
    <img
      src={url}
      alt=""
      width={32}
      height={32}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="h-8 w-8 shrink-0 rounded-lg border border-[var(--line)] bg-[var(--bg-inset)] object-cover"
    />
  );
}
