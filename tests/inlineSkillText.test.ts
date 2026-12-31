import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InlineSkillText } from "@/components/InlineSkillText";
import {
  buildInlineSkillEntries,
  tokenizeInlineSkills,
  type InlineSkillEntry,
} from "@/lib/inlineSkillText";
import type { JobGuide } from "@/lib/jobGuideSchema";
import { readJobGuideFile } from "@/lib/jobGuideRepository";
import type { JobSkillCatalogEntry } from "@/lib/jobSkillSchema";

const IRON_B: InlineSkillEntry = {
  name: "매시브 파이어 : IRON-B",
  iconUrl: "https://open.api.nexon.com/static/maplestory/skill/icon/iron.png",
};
const MASSIVE: InlineSkillEntry = {
  name: "매시브 파이어",
  iconUrl: "https://open.api.nexon.com/static/maplestory/skill/icon/massive.png",
};
const MICRO: InlineSkillEntry = {
  name: "마이크로 미사일 컨테이너",
  iconUrl: "https://open.api.nexon.com/static/maplestory/skill/icon/micro.png",
};
const DISTORTION: InlineSkillEntry = {
  name: "디스토션 필드",
  iconUrl: "https://open.api.nexon.com/static/maplestory/skill/icon/distortion.png",
};

describe("tokenizeInlineSkills", () => {
  it("matches longest skill names first and keeps surrounding prose", () => {
    const tokens = tokenizeInlineSkills(
      "매시브 파이어 : IRON-B를 키다운하며 마이크로 미사일 컨테이너와 디스토션 필드를 사용한다.",
      [MASSIVE, IRON_B, MICRO, DISTORTION],
    );

    expect(tokens).toEqual([
      { type: "skill", text: "매시브 파이어 : IRON-B", iconUrl: IRON_B.iconUrl },
      { type: "text", text: "를 키다운하며 " },
      { type: "skill", text: "마이크로 미사일 컨테이너", iconUrl: MICRO.iconUrl },
      { type: "text", text: "와 " },
      { type: "skill", text: "디스토션 필드", iconUrl: DISTORTION.iconUrl },
      { type: "text", text: "를 사용한다." },
    ]);
  });

  it("tolerates whitespace and case differences and leaves unknown names as text", () => {
    const tokens = tokenizeInlineSkills(
      "매시브 파이어: iron-b 후 딜은 마미컨으로 채운다.",
      [IRON_B],
    );

    expect(tokens).toEqual([
      { type: "skill", text: "매시브 파이어: iron-b", iconUrl: IRON_B.iconUrl },
      { type: "text", text: " 후 딜은 마미컨으로 채운다." },
    ]);
  });

  it("returns plain text when there are no entries or no matches", () => {
    expect(tokenizeInlineSkills("평범한 문장", [])).toEqual([
      { type: "text", text: "평범한 문장" },
    ]);
    expect(tokenizeInlineSkills("", [IRON_B])).toEqual([]);
    expect(tokenizeInlineSkills("스킬 언급 없음", [IRON_B])).toEqual([
      { type: "text", text: "스킬 언급 없음" },
    ]);
  });
});

describe("buildInlineSkillEntries", () => {
  const baseGuide = {
    mechanics: [{ name: "디스토션 필드", detail: "상세" }],
    rotation: { sequence: ["소울 컨트랙트"] },
    hyper: { active: ["테스트 스킬(60초 준극딜)"] },
    utility: [{ name: "존재하지 않는 스킬", detail: "상세" }],
    linkSkills: { boss: ["소울 컨트랙트"] },
  } as unknown as JobGuide;

  const catalog: JobSkillCatalogEntry = {
    jobName: "테스트",
    skills: [
      {
        name: "호밍 미사일 VI",
        grade: "6",
        icon: "https://open.api.nexon.com/static/maplestory/skill/icon/homing.png",
      },
      {
        name: "매시브 파이어 : IRON-B",
        grade: "4",
        icon: "https://open.api.nexon.com/static/maplestory/skill/icon/iron.png",
      },
      {
        name: "테스트 스킬(강화)",
        grade: "4",
        icon: "https://open.api.nexon.com/static/maplestory/skill/icon/test.png",
      },
    ],
  };

  it("merges catalog icons, guide structured names, and aliases", () => {
    const entries = buildInlineSkillEntries(baseGuide, catalog);
    const byName = new Map(entries.map((entry) => [entry.name, entry.iconUrl]));

    expect(byName.get("호밍 미사일 VI")).toContain("/homing.png");
    expect(byName.get("호밍 미사일")).toContain("/homing.png");
    expect(byName.get("매시브 파이어 : IRON-B")).toContain("/iron.png");
    expect(byName.get("테스트 스킬")).toContain("/test.png");
    expect(byName.get("테스트 스킬(강화)")).toContain("/test.png");
    // Resolved through the existing skill icon map
    expect(byName.get("디스토션 필드")).toContain("open.api.nexon.com");
    expect(byName.get("소울 컨트랙트")).toContain("open.api.nexon.com");
    // Names without any icon are skipped
    expect(byName.has("존재하지 않는 스킬")).toBe(false);
  });

  it("sorts entries longest-first for greedy matching", () => {
    const entries = buildInlineSkillEntries(baseGuide, catalog);
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i - 1]!.name.length).toBeGreaterThanOrEqual(
        entries[i]!.name.length,
      );
    }
  });

  it("tokenizes the mechanic guide prose with catalog icons", async () => {
    const guide = await readJobGuideFile("mechanic");
    if (!guide) throw new Error("mechanic guide missing");

    const entries = buildInlineSkillEntries(guide, {
      jobName: "메카닉",
      skills: [
        { name: "매시브 파이어 : IRON-B", grade: "4", icon: IRON_B.iconUrl },
        { name: "마이크로 미사일 컨테이너", grade: "5", icon: MICRO.iconUrl },
        { name: "스키드 대쉬", grade: "1", icon: DISTORTION.iconUrl },
        { name: "디스토션 필드", grade: "4", icon: DISTORTION.iconUrl },
      ],
    });

    const firstStep = guide.rotation.normal!.steps[0]!;
    const tokens = tokenizeInlineSkills(firstStep, entries);
    const skillNames = tokens
      .filter((token) => token.type === "skill")
      .map((token) => token.text);
    expect(skillNames).toEqual([
      "매시브 파이어 : IRON-B",
      "스키드 대쉬",
    ]);

    const mechanicsDetail = guide.mechanics[1]!.detail;
    const detailSkillNames = tokenizeInlineSkills(mechanicsDetail, entries)
      .filter((token) => token.type === "skill")
      .map((token) => token.text);
    expect(detailSkillNames).toContain("마이크로 미사일 컨테이너");
    expect(detailSkillNames).toContain("디스토션 필드");
  });
});

describe("InlineSkillText", () => {
  it("renders inline icon images in front of recognized skill names", () => {
    const html = renderToStaticMarkup(
      createElement(InlineSkillText, {
        text: "디스토션 필드를 쿨마다 사용한다.",
        skills: [DISTORTION],
      }),
    );
    expect(html).toContain(`src="${DISTORTION.iconUrl}"`);
    expect(html).toContain("디스토션 필드");
    expect(html).toContain("를 쿨마다 사용한다.");
  });

  it("renders plain text without icons when nothing matches", () => {
    const html = renderToStaticMarkup(
      createElement(InlineSkillText, { text: "아이콘 없는 문장", skills: [] }),
    );
    expect(html).toBe("아이콘 없는 문장");
  });
});
