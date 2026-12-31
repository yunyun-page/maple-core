// @vitest-environment happy-dom
import os from "node:os";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { JobDetailView } from "@/components/JobDetailView";
import {
  DEFAULT_JOB_INTRO_PATH,
  getJobOfficialIntro,
  readJobIntroStore,
} from "@/lib/jobIntroRepository";
import { JobIntroStoreSchema } from "@/lib/jobIntroSchema";
import { JOB_REGISTRY } from "@/lib/jobRegistry";
import type { JobDetailData } from "@/lib/jobViewTypes";

describe("official job intro", () => {
  it("covers all registry jobs with schema-valid N23Job metadata", async () => {
    const store = await readJobIntroStore(DEFAULT_JOB_INTRO_PATH);
    expect(() => JobIntroStoreSchema.parse(store)).not.toThrow();
    expect(Object.keys(store.jobs).length).toBe(JOB_REGISTRY.length);
    for (const job of JOB_REGISTRY) {
      const intro = store.jobs[job.slug];
      expect(intro, `${job.slug} 공식 소개 누락`).toBeDefined();
      expect(intro?.officialId).toBe(job.id);
      expect(intro?.tagline.length).toBeGreaterThan(0);
      expect(intro?.description.length).toBeGreaterThan(10);
      expect(intro?.sourceUrl).toContain(`/Guide/N23Job/View/${job.id}`);
    }

    const hero = await getJobOfficialIntro("hero");
    expect(hero?.tagline).toBe("전투의 극의");
    expect(hero?.maxLevel).toBe("Lv.350");
  });

  it("falls back to an empty store on ENOENT", async () => {
    const missingPath = path.join(
      os.tmpdir(),
      `maple-nonexistent-intro-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
    );
    const store = await readJobIntroStore(missingPath);
    expect(store.jobs).toEqual({});
    expect(await getJobOfficialIntro("hero", missingPath)).toBeNull();
  });

  it("renders the official tagline and description in the job hero", async () => {
    const heroJob = JOB_REGISTRY.find((job) => job.slug === "hero");
    const intro = await getJobOfficialIntro("hero");
    expect(heroJob).toBeDefined();
    expect(intro).not.toBeNull();

    const data: JobDetailData = {
      job: heroJob!,
      history: [],
      minorFixes: [],
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      act(() => {
        root.render(createElement(JobDetailView, { data, officialIntro: intro }));
      });
      expect(container.textContent).toContain("전투의 극의");
      expect(container.textContent).toContain(
        "공간마저 베어내는 극의에 달한 전투 능력이 특징인 전사입니다.",
      );
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });
});
