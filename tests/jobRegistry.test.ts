import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  JOB_BY_NAME,
  JOB_BY_SLUG,
  JOB_REGISTRY,
  getAllJobNames,
  resolveJobByName,
} from "@/lib/jobRegistry";
import { KNOWN_JOB_NAMES } from "@/lib/playerProfile";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("jobRegistry", () => {
  it("contains all 48 official Nexon N23Job entries with IDs 1..43 and 45..49", () => {
    expect(JOB_REGISTRY).toHaveLength(48);
    expect(JOB_BY_SLUG.size).toBe(48);
    expect(JOB_BY_NAME.size).toBe(48);

    const expectedIds = [
      ...Array.from({ length: 43 }, (_, i) => i + 1),
      45,
      46,
      47,
      48,
      49,
    ];
    const actualIds = JOB_REGISTRY.map((j) => j.id).sort((a, b) => a - b);
    expect(actualIds).toEqual(expectedIds);

    for (const job of JOB_REGISTRY) {
      expect(job.slug).toMatch(/^[a-z0-9-]+$/);
      expect(job.officialUrl).toBe(
        `https://maplestory.nexon.com/Guide/N23Job/View/${job.id}`,
      );
      expect(job.bannerUrl).toBe(
        `https://lwi.nexon.com/maplestory/guide/char_info/char_view/char${job.id}.jpg`,
      );
      expect(job.avatarUrl).toBe(`/images/jobs/${job.slug}.png`);
    }
  });

  it("includes official metadata for recent classes 렌 (48) and 레테 (49)", () => {
    const ren = JOB_BY_SLUG.get("ren");
    expect(ren).toMatchObject({
      id: 48,
      name: "렌",
      branch: "아니마",
      role: "전사",
    });

    const lethe = JOB_BY_SLUG.get("lethe");
    expect(lethe).toMatchObject({
      id: 49,
      name: "레테",
      branch: "마족",
      role: "마법사",
    });
  });

  it("resolves exact names, whitespace variants, community aliases, and slugs", () => {
    expect(resolveJobByName("히어로")?.slug).toBe("hero");
    expect(resolveJobByName("데몬 슬레이어")?.slug).toBe("demon-slayer");
    expect(resolveJobByName("데몬슬레이어")?.slug).toBe("demon-slayer");
    expect(resolveJobByName("데슬")?.slug).toBe("demon-slayer");
    expect(resolveJobByName("데벤")?.slug).toBe("demon-avenger");
    expect(resolveJobByName("보마")?.slug).toBe("bowmaster");
    expect(resolveJobByName("윈브")?.slug).toBe("wind-breaker");
    expect(resolveJobByName("듀블")?.slug).toBe("dual-blade");
    expect(resolveJobByName("듀얼블레이더")?.slug).toBe("dual-blade");
    expect(resolveJobByName("불독")?.slug).toBe("arch-mage-fp");
    expect(resolveJobByName("아크메이지(불, 독)")?.slug).toBe("arch-mage-fp");
    expect(resolveJobByName("썬콜")?.slug).toBe("arch-mage-il");
    expect(resolveJobByName("캐슈")?.slug).toBe("cannon-shooter");
    expect(resolveJobByName("캐논마스터")?.slug).toBe("cannon-shooter");
    expect(resolveJobByName("mechanic")?.slug).toBe("mechanic");
    expect(resolveJobByName("  \u00a0라라\u00a0 ")?.slug).toBe("lara");

    // Non-individual group labels and unknown strings must return null
    expect(resolveJobByName("공통")).toBeNull();
    expect(resolveJobByName("모험가 궁수 공통")).toBeNull();
    expect(resolveJobByName("데몬 공통")).toBeNull();
    expect(resolveJobByName("")).toBeNull();
    expect(resolveJobByName(null)).toBeNull();
    expect(resolveJobByName(undefined)).toBeNull();
  });

  it("derives KNOWN_JOB_NAMES in playerProfile directly from getAllJobNames", () => {
    const names = getAllJobNames();
    expect(names).toHaveLength(48);
    expect(KNOWN_JOB_NAMES).toEqual(names);
    expect(KNOWN_JOB_NAMES).toContain("히어로");
    expect(KNOWN_JOB_NAMES).toContain("렌");
    expect(KNOWN_JOB_NAMES).toContain("레테");
  });

  it("has all 48 valid official PNG icons downloaded under public/images/jobs", () => {
    const dir = path.resolve(process.cwd(), "public/images/jobs");
    for (const job of JOB_REGISTRY) {
      const filePath = path.join(dir, `${job.slug}.png`);
      expect(fs.existsSync(filePath), `missing icon for ${job.slug}`).toBe(
        true,
      );
      const buf = fs.readFileSync(filePath);
      expect(buf.length).toBeGreaterThan(100);
      expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    }
  });
});
