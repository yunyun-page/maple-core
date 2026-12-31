import {
  tokenizeInlineSkills,
  type InlineSkillEntry,
} from "@/lib/inlineSkillText";
import { SkillIcon } from "./SkillIcon";

interface InlineSkillTextProps {
  text: string;
  skills: readonly InlineSkillEntry[];
}

/**
 * Renders guide prose with a small skill icon in front of every recognized
 * skill name (e.g. "[icon] 매시브 파이어 : IRON-B를 키다운하며 ...").
 */
export function InlineSkillText({ text, skills }: InlineSkillTextProps) {
  const tokens = tokenizeInlineSkills(text, skills);
  if (tokens.every((token) => token.type === "text")) {
    return <>{text}</>;
  }

  return (
    <>
      {tokens.map((token, idx) =>
        token.type === "skill" ? (
          <span
            key={`${idx}-${token.text}`}
            className="inline-flex items-center gap-1 align-middle"
          >
            <SkillIcon url={token.iconUrl} size="inline" />
            <span className="font-semibold ui-ink">{token.text}</span>
          </span>
        ) : (
          <span key={`${idx}-text`}>{token.text}</span>
        ),
      )}
    </>
  );
}
