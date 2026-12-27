import { describe, expect, it } from "vitest";
import type { Schema } from "@google/genai";
import {
  PATCH_REFINEMENT_JSON_SCHEMA,
  PATCH_REFINEMENT_RESPONSE_SCHEMA,
  PATCH_SUMMARY_JSON_SCHEMA,
  PATCH_SUMMARY_RESPONSE_SCHEMA,
} from "@/pipeline/prompt";

type JsonNode = Record<string, unknown>;

function normType(g: Schema): unknown {
  const t = g.type as string | undefined;
  if (!t) return g.nullable ? ["null"] : undefined;
  const lower = t.toLowerCase();
  return g.nullable && lower !== "null" ? [lower, "null"] : lower;
}

function normEnum(g: Schema): unknown[] {
  const values = (g.enum ?? []).slice() as unknown[];
  if (g.nullable && !values.includes(null)) values.push(null);
  return values;
}

function comparePair(g: Schema, j: JsonNode, path: string, out: string[]): void {
  const gt = normType(g);
  if (JSON.stringify(gt) !== JSON.stringify(j.type)) {
    out.push(`${path}.type gemini=${JSON.stringify(gt)} json=${JSON.stringify(j.type)}`);
  }
  if ((g.description ?? undefined) !== (j.description ?? undefined)) {
    out.push(`${path}.description`);
  }
  const gEnum = g.enum ? normEnum(g) : ((j.enum as unknown[]) ?? []);
  const jEnum = (j.enum as unknown[]) ?? [];
  if (JSON.stringify(gEnum) !== JSON.stringify(jEnum)) {
    out.push(`${path}.enum gemini=${JSON.stringify(gEnum)} json=${JSON.stringify(jEnum)}`);
  }
  if (g.items || j.items) {
    comparePair(g.items as Schema, (j.items ?? {}) as JsonNode, `${path}.items`, out);
  }
  const gProps = Object.keys(g.properties ?? {});
  const jProps = Object.keys((j.properties ?? {}) as Record<string, unknown>);
  if (JSON.stringify(gProps.sort()) !== JSON.stringify(jProps.sort())) {
    out.push(`${path}.properties keys ${gProps.join(",")} vs ${jProps.join(",")}`);
  }
  for (const key of gProps) {
    comparePair(
      (g.properties as Record<string, Schema>)[key],
      ((j.properties as Record<string, JsonNode>) ?? {})[key] ?? {},
      `${path}.properties.${key}`,
      out,
    );
  }
  if (JSON.stringify(g.required ?? []) !== JSON.stringify(j.required ?? [])) {
    out.push(`${path}.required gemini=${JSON.stringify(g.required)} json=${JSON.stringify(j.required)}`);
  }
  if (Number(g.minItems ?? -1) !== Number(j.minItems ?? -1)) {
    out.push(`${path}.minItems`);
  }
  if (Number(g.maxItems ?? -1) !== Number(j.maxItems ?? -1)) {
    out.push(`${path}.maxItems`);
  }
  const gAny = g.anyOf ?? [];
  const jAny = (j.anyOf as JsonNode[]) ?? [];
  if (gAny.length !== jAny.length) {
    out.push(`${path}.anyOf length`);
  }
  gAny.forEach((sub, idx) => {
    comparePair(sub as Schema, jAny[idx] ?? {}, `${path}.anyOf[${idx}]`, out);
  });
}

describe("response schema single-source parity", () => {
  it.each([
    ["summary", PATCH_SUMMARY_RESPONSE_SCHEMA, PATCH_SUMMARY_JSON_SCHEMA],
    ["refinement", PATCH_REFINEMENT_RESPONSE_SCHEMA, PATCH_REFINEMENT_JSON_SCHEMA],
  ] as const)("%s JSON Schema is semantically derived from the Gemini literal", (_name, gemini, json) => {
    const mismatches: string[] = [];
    comparePair(gemini as Schema, json as JsonNode, "$", mismatches);
    expect(mismatches).toEqual([]);
  });
});
