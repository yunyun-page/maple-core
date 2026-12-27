import type { APIRoute, GetStaticPaths } from "astro";
import { BUILD_ID } from "@/lib/buildVersion";
import { loadPatchReaderDocument } from "@/lib/patchAuxData";
import { patchRepository } from "@/lib/repository";

export const getStaticPaths: GetStaticPaths = async () => {
  const patches = await patchRepository.listPatches();
  return patches.map((p) => ({
    params: {
      buildId: BUILD_ID,
      id: p.id,
    },
  }));
};

export const GET: APIRoute = async ({ params }) => {
  const id = params.id;
  if (!id) {
    return new Response(JSON.stringify({ error: "missing patch id" }), {
      status: 400,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  const doc = await loadPatchReaderDocument(id);
  if (!doc) {
    return new Response(JSON.stringify({ error: "patch not found" }), {
      status: 404,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  return new Response(JSON.stringify(doc), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
};
