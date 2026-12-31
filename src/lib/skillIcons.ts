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
  iconUrlByName.set(normalizeSkillName(name), url);
  const baseName = name.split("-")[0]?.trim();
  if (baseName) {
    const normalizedBase = normalizeSkillName(baseName);
    if (!iconUrlByName.has(normalizedBase)) {
      iconUrlByName.set(normalizedBase, url);
    }
  }
}

export function getSkillIconUrl(name: string): string | undefined {
  return iconUrlByName.get(normalizeSkillName(name));
}
