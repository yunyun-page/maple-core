import skillIcons from "../../data/jobs/skill-icons.json";

function normalizeSkillName(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[·/:]/g, "-")
    .replace(/-+/g, "-");
}

const iconUrlByName = new Map<string, string>();

for (const [name, url] of Object.entries(skillIcons)) {
  const normalized = normalizeSkillName(name);
  iconUrlByName.set(normalized, url);

  const baseName = name.split("-")[0]?.trim();
  if (baseName) {
    const normalizedBase = normalizeSkillName(baseName);
    if (!iconUrlByName.has(normalizedBase)) {
      iconUrlByName.set(normalizedBase, url);
    }
  }

  // 6차 스킬("... VI")은 가이드에서 "... 6" 또는 "... VI"로 혼용된다.
  const withoutVi = normalized.replace(/vi$/, "");
  if (withoutVi !== normalized && !iconUrlByName.has(withoutVi)) {
    iconUrlByName.set(withoutVi, url);
  }
  if (withoutVi !== normalized && !iconUrlByName.has(`${withoutVi}6`)) {
    iconUrlByName.set(`${withoutVi}6`, url);
  }
}

function lookupVariants(name: string): string[] {
  const normalized = normalizeSkillName(name);
  const variants = [normalized];
  const withoutSix = normalized.replace(/6$/, "");
  if (withoutSix !== normalized) {
    variants.push(withoutSix, `${withoutSix}vi`);
  }
  const withoutVi = normalized.replace(/vi$/, "");
  if (withoutVi !== normalized) {
    variants.push(withoutVi, `${withoutVi}6`);
  }
  return variants;
}

export function getSkillIconUrl(name: string): string | undefined {
  for (const variant of lookupVariants(name)) {
    const hit = iconUrlByName.get(variant);
    if (hit) return hit;
  }
  return undefined;
}
