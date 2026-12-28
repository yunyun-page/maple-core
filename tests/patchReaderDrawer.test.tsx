// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PatchReaderDrawer } from "@/components/PatchReaderDrawer";
import type { PatchReaderDocumentView } from "@/lib/patchAuxData";

const DOC: PatchReaderDocumentView = {
  patchId: "test-patch",
  version: "v1",
  title: "desc",
  sourceNotices: [],
  sections: [
    { id: "s1", title: "Section 1", html: "<p>Hello</p>", textLength: 5 },
  ],
  generatedAt: "2026-01-01T00:00:00.000Z",
};

let container: HTMLDivElement;
let root: Root;
let trigger: HTMLButtonElement;

function renderDrawer(open: boolean, onClose: () => void) {
  act(() => {
    root.render(
      <div>
        <button ref={(el) => { trigger = el as HTMLButtonElement; }} type="button">
          trigger
        </button>
        <PatchReaderDrawer
          open={open}
          onClose={onClose}
          readerDataUrl="https://example.test/reader.json"
          patchTitle="Patch Title"
          sourceUrl="https://example.test/source"
        />
      </div>,
    );
  });
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function stubOffsetParent(els: Element[]) {
  for (const el of els) {
    Object.defineProperty(el, "offsetParent", {
      configurable: true,
      get: () => document.body,
    });
  }
}

function focusablesInDialog(): HTMLElement[] {
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  return Array.from(
    dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => DOC })),
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("PatchReaderDrawer accessibility parity", () => {
  it("marks sibling body children inert on open and removes inert on close", async () => {
    renderDrawer(false, () => {});
    expect(container.hasAttribute("inert")).toBe(false);
    renderDrawer(true, () => {});
    await flush();
    expect(container.hasAttribute("inert")).toBe(true);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.hasAttribute("inert")).toBe(false);
    renderDrawer(false, () => {});
    expect(container.hasAttribute("inert")).toBe(false);
  });

  it("renders scroll pane as focusable labelled region", async () => {
    renderDrawer(true, () => {});
    await flush();
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    const pane = dialog.querySelector("[data-scroll-pane]") as HTMLElement;
    expect(pane).not.toBeNull();
    expect(pane.getAttribute("tabindex")).toBe("0");
    expect((pane as HTMLElement).tabIndex).toBe(0);
    expect(pane.getAttribute("role")).toBe("region");
    expect(pane.getAttribute("aria-labelledby")).toBe(
      dialog.getAttribute("aria-labelledby"),
    );
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("traps Tab and Shift+Tab inside dialog", async () => {
    renderDrawer(true, () => {});
    await flush();
    const focusables = focusablesInDialog();
    stubOffsetParent(focusables);
    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    act(() => { last.focus(); });
    expect(document.activeElement).toBe(last);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(first);

    act(() => { first.focus(); });
    expect(document.activeElement).toBe(first);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(last);
  });

  it("restores focus to trigger after inert removal on close", async () => {
    renderDrawer(false, () => {});
    act(() => { trigger.focus(); });
    expect(document.activeElement).toBe(trigger);
    renderDrawer(true, () => {});
    await flush();
    expect(container.hasAttribute("inert")).toBe(true);
    // move focus into dialog as open normally does
    act(() => { focusablesInDialog()[0]?.focus(); });
    renderDrawer(false, () => {});
    expect(container.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on Escape", async () => {
    const onClose = vi.fn();
    renderDrawer(true, onClose);
    await flush();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
