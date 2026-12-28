import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SWIPE_CONFIG,
  attachModalDeckSwipe,
  computeDampedDragX,
  evaluateSwipeGesture,
  isInteractiveSwipeTarget,
  readCurrentTranslateX,
  rubberband,
  type SwipeCommitAction,
} from "@/hooks/useModalSwipe";
import {
  cancelModalScrollUpdate,
  resolvePostNavFocusTarget,
  scheduleModalScrollUpdate,
} from "@/components/ModalDialogShell";

describe("evaluateSwipeGesture", () => {
  it("rejects vertical or unlocked gestures", () => {
    expect(
      evaluateSwipeGesture({
        dx: -150,
        dy: 10,
        elapsedMs: 120,
        containerWidth: 390,
        axis: "vertical",
        hasPrev: true,
        hasNext: true,
      }),
    ).toBeNull();

    expect(
      evaluateSwipeGesture({
        dx: -150,
        dy: 10,
        elapsedMs: 120,
        containerWidth: 390,
        axis: null,
        hasPrev: true,
        hasNext: true,
      }),
    ).toBeNull();
  });

  it("rejects short accidental brushes even when fast", () => {
    expect(
      evaluateSwipeGesture({
        dx: -45,
        dy: 2,
        elapsedMs: 40,
        containerWidth: 390,
        axis: "horizontal",
        hasPrev: true,
        hasNext: true,
      }),
    ).toBeNull();

    expect(
      evaluateSwipeGesture({
        dx: 60,
        dy: 5,
        elapsedMs: 50,
        containerWidth: 390,
        axis: "horizontal",
        hasPrev: true,
        hasNext: true,
      }),
    ).toBeNull();
  });

  it("accepts deliberate horizontal drags meeting distance threshold", () => {
    expect(
      evaluateSwipeGesture({
        dx: -110,
        dy: 12,
        elapsedMs: 450,
        containerWidth: 390,
        axis: "horizontal",
        hasPrev: true,
        hasNext: true,
      }),
    ).toBe("next");

    expect(
      evaluateSwipeGesture({
        dx: 110,
        dy: -15,
        elapsedMs: 450,
        containerWidth: 390,
        axis: "horizontal",
        hasPrev: true,
        hasNext: true,
      }),
    ).toBe("prev");
  });

  it("accepts fast deliberate horizontal flicks and rejects diagonal flicks", () => {
    expect(
      evaluateSwipeGesture({
        dx: -70,
        dy: 8,
        elapsedMs: 100,
        containerWidth: 390,
        axis: "horizontal",
        hasPrev: true,
        hasNext: true,
      }),
    ).toBe("next");

    expect(
      evaluateSwipeGesture({
        dx: -70,
        dy: 40,
        elapsedMs: 100,
        containerWidth: 390,
        axis: "horizontal",
        hasPrev: true,
        hasNext: true,
      }),
    ).toBeNull();
  });

  it("respects prev/next boundaries", () => {
    expect(
      evaluateSwipeGesture({
        dx: 140,
        dy: 0,
        elapsedMs: 200,
        containerWidth: 390,
        axis: "horizontal",
        hasPrev: false,
        hasNext: true,
      }),
    ).toBeNull();

    expect(
      evaluateSwipeGesture({
        dx: -140,
        dy: 0,
        elapsedMs: 200,
        containerWidth: 390,
        axis: "horizontal",
        hasPrev: true,
        hasNext: false,
      }),
    ).toBeNull();
  });
});

describe("evaluateSwipeGesture instantaneous velocity", () => {
  const base = {
    dy: 0,
    containerWidth: 390,
    axis: "horizontal" as const,
    hasPrev: true,
    hasNext: true,
  };

  it("commits a fast flick using instantaneous velocityX below the distance threshold", () => {
    // 80px < distance threshold (max(88, 390 * 0.24) = 93.6); average velocity
    // over 300ms would be only 0.27 px/ms, but the instantaneous flick commits.
    expect(
      evaluateSwipeGesture({
        ...base,
        dx: -80,
        elapsedMs: 300,
        velocityX: -1.4,
        lastMoveGapMs: 10,
      }),
    ).toBe("next");
  });

  it("keeps velocity when the pause is within STILL_THRESHOLD_MS", () => {
    expect(
      evaluateSwipeGesture({
        ...base,
        dx: -80,
        elapsedMs: 300,
        velocityX: -1.4,
        lastMoveGapMs: SWIPE_CONFIG.STILL_THRESHOLD_MS,
      }),
    ).toBe("next");
  });

  it("zeroes velocity when the pointer paused longer than STILL_THRESHOLD_MS so a short drag cancels", () => {
    expect(
      evaluateSwipeGesture({
        ...base,
        dx: -80,
        elapsedMs: 300,
        velocityX: -1.4,
        lastMoveGapMs: 60,
      }),
    ).toBeNull();
  });

  it("cancels the commit on an opposite-direction flick even past the distance threshold", () => {
    // dx -120 would be a distance commit, but the rightward flick cancels it.
    expect(
      evaluateSwipeGesture({
        ...base,
        dx: -120,
        elapsedMs: 200,
        velocityX: 0.6,
        lastMoveGapMs: 5,
      }),
    ).toBeNull();
    expect(
      evaluateSwipeGesture({
        ...base,
        dx: 120,
        elapsedMs: 200,
        velocityX: -0.6,
        lastMoveGapMs: 5,
      }),
    ).toBeNull();
  });

  it("ignores small opposite-direction jitter below 0.2 px/ms", () => {
    expect(
      evaluateSwipeGesture({
        ...base,
        dx: -120,
        elapsedMs: 200,
        velocityX: 0.1,
        lastMoveGapMs: 5,
      }),
    ).toBe("next");
  });

  it("falls back to average velocity when velocityX is omitted", () => {
    expect(
      evaluateSwipeGesture({ ...base, dx: -70, elapsedMs: 100 }),
    ).toBe("next");
    expect(
      evaluateSwipeGesture({ ...base, dx: -80, elapsedMs: 300 }),
    ).toBeNull();
  });
});

describe("rubberband", () => {
  it("returns 0 for zero overshoot or non-positive dim", () => {
    expect(rubberband(0, 420)).toBe(0);
    expect(rubberband(100, 0)).toBe(0);
    expect(rubberband(100, -5)).toBe(0);
  });

  it("is symmetric around zero", () => {
    expect(rubberband(-120, 420, 0.55)).toBeCloseTo(
      -rubberband(120, 420, 0.55),
      10,
    );
  });

  it("is monotonic, sublinear, and asymptotically bounded by dim", () => {
    let prev = 0;
    for (const overshoot of [10, 50, 100, 200, 400, 800, 1600]) {
      const value = rubberband(overshoot, 420, 0.55);
      expect(value).toBeGreaterThan(prev);
      expect(value).toBeLessThan(420);
      prev = value;
    }
    expect(Math.abs(rubberband(1_000_000, 420, 0.55))).toBeLessThan(420);
    expect(rubberband(100, 420, 0.55)).toBeLessThan(100);
  });
});

describe("computeDampedDragX", () => {
  it("tracks 1:1 when neighbor exists and applies rubber-band resistance at boundaries", () => {
    const allowed = computeDampedDragX(-100, true, true);
    const blocked = computeDampedDragX(-100, true, false);
    expect(allowed).toBe(-100);
    expect(blocked).toBeCloseTo(rubberband(-100, 420, 0.55), 10);
    expect(Math.abs(allowed)).toBeGreaterThan(Math.abs(blocked));
    expect(computeDampedDragX(-400, true, false)).toBeCloseTo(
      rubberband(-400, 420, 0.55),
      10,
    );
    expect(computeDampedDragX(600, true, true, 400)).toBe(400);
    expect(computeDampedDragX(0, true, false)).toBe(0);
  });
});

interface MockListenerTarget {
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  dispatch: (type: string, event: Record<string, unknown>) => void;
}

function createListenerTarget(): MockListenerTarget {
  const listeners = new Map<string, Set<EventListener>>();
  return {
    addEventListener(type, listener) {
      const fn =
        typeof listener === "function" ? listener : listener.handleEvent.bind(listener);
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type, listener) {
      const fn =
        typeof listener === "function" ? listener : listener.handleEvent.bind(listener);
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event) {
      for (const fn of listeners.get(type) ?? []) {
        fn(event as unknown as Event);
      }
    },
  };
}

describe("attachModalDeckSwipe performance regressions", () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      globalThis.window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      globalThis.document = originalDocument;
    }
  });

  function setupSwipeHarness(
    initialWidth = 400,
    opts: { animating?: boolean; liveX?: number } = {},
  ) {
    let currentWidth = initialWidth;
    const widthReadSpy = vi.fn(() => currentWidth);
    const removeAllRanges = vi.fn();

    const mockWindowTarget = createListenerTarget();
    const mockDocumentTarget = createListenerTarget();

    let computedTransform = opts.animating
      ? `matrix(1, 0, 0, 1, ${opts.liveX ?? 0}, 0)`
      : "none";

    globalThis.window = {
      innerWidth: 1024,
      addEventListener: mockWindowTarget.addEventListener,
      removeEventListener: mockWindowTarget.removeEventListener,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      getSelection: () => ({ removeAllRanges }),
      getComputedStyle: () => ({ transform: computedTransform }),
    } as unknown as Window & typeof globalThis;

    globalThis.document = {
      visibilityState: "visible",
      addEventListener: mockDocumentTarget.addEventListener,
      removeEventListener: mockDocumentTarget.removeEventListener,
    } as unknown as Document;

    const gestureTarget = Object.assign(createListenerTarget(), {
      get clientWidth() {
        return 0;
      },
    });
    const stage = {
      get clientWidth() {
        return widthReadSpy();
      },
    };
    const setAttribute = vi.fn();
    const track = {
      style: { transition: "", transform: "" },
      setAttribute,
    };
    const onDragStart = vi.fn();
    const onCommit = vi.fn<(action: SwipeCommitAction) => void>();
    const isAnimatingRef = { current: opts.animating ?? false };
    const onInterruptAnimation = vi.fn(() => {
      isAnimatingRef.current = false;
    });

    const cleanup = attachModalDeckSwipe({
      gestureTarget: gestureTarget as unknown as HTMLElement,
      stageRef: { current: stage as unknown as HTMLElement },
      trackRef: { current: track as unknown as HTMLElement },
      isAnimatingRef,
      navRef: { current: { hasPrev: true, hasNext: true } },
      callbacksRef: {
        current: { onDragStart, onCommit, onInterruptAnimation },
      },
    });

    return {
      gestureTarget,
      mockWindowTarget,
      track,
      widthReadSpy,
      setAttribute,
      removeAllRanges,
      onDragStart,
      onCommit,
      isAnimatingRef,
      onInterruptAnimation,
      setComputedTransform: (value: string) => {
        computedTransform = value;
      },
      setWidth: (w: number) => {
        currentWidth = w;
      },
      cleanup,
    };
  }

  it("reads clientWidth once per touch gesture, deduplicates data-sliding writes, and refreshes width on next gesture", () => {
    const h = setupSwipeHarness(400);

    // Gesture 1: touchstart + 4 touchmove in same direction + 1 reversal + touchend
    h.gestureTarget.dispatch("touchstart", {
      touches: [{ clientX: 300, clientY: 200 }],
    });
    expect(h.widthReadSpy).toHaveBeenCalledTimes(1);

    const preventDefault = vi.fn();
    for (const x of [270, 240, 200, 160]) {
      h.gestureTarget.dispatch("touchmove", {
        touches: [{ clientX: x, clientY: 200 }],
        cancelable: true,
        preventDefault,
      });
    }

    // Still only one clientWidth read and one data-sliding="next" write
    expect(h.widthReadSpy).toHaveBeenCalledTimes(1);
    expect(h.setAttribute).toHaveBeenCalledTimes(1);
    expect(h.setAttribute).toHaveBeenLastCalledWith("data-sliding", "next");

    // Reversing direction past 0 writes data-sliding="prev" once
    h.gestureTarget.dispatch("touchmove", {
      touches: [{ clientX: 350, clientY: 200 }],
      cancelable: true,
      preventDefault,
    });
    h.gestureTarget.dispatch("touchmove", {
      touches: [{ clientX: 430, clientY: 200 }],
      cancelable: true,
      preventDefault,
    });
    expect(h.setAttribute).toHaveBeenCalledTimes(2);
    expect(h.setAttribute).toHaveBeenLastCalledWith("data-sliding", "prev");

    h.gestureTarget.dispatch("touchend", {});
    expect(h.widthReadSpy).toHaveBeenCalledTimes(1);
    expect(h.onCommit).toHaveBeenCalledWith("prev");

    // Gesture 2 after resize: reads updated width once and resets slidingDir
    h.setWidth(800);
    h.gestureTarget.dispatch("touchstart", {
      touches: [{ clientX: 500, clientY: 200 }],
    });
    expect(h.widthReadSpy).toHaveBeenCalledTimes(2);

    h.gestureTarget.dispatch("touchmove", {
      touches: [{ clientX: 460, clientY: 200 }],
      cancelable: true,
      preventDefault,
    });
    expect(h.setAttribute).toHaveBeenCalledTimes(3);
    expect(h.setAttribute).toHaveBeenLastCalledWith("data-sliding", "next");

    h.cleanup();
  });

  it("falls back to 360 when stage clientWidth is 0 on gesture start", () => {
    const h = setupSwipeHarness(0);

    h.gestureTarget.dispatch("touchstart", {
      touches: [{ clientX: 300, clientY: 200 }],
    });
    expect(h.widthReadSpy).toHaveBeenCalledTimes(1);

    // Drag by 100px: exceeds max(88, 360 * 0.24 = 86.4) so commits "next"
    h.gestureTarget.dispatch("touchmove", {
      touches: [{ clientX: 200, clientY: 200 }],
      cancelable: true,
      preventDefault: vi.fn(),
    });
    h.gestureTarget.dispatch("touchend", {});

    expect(h.widthReadSpy).toHaveBeenCalledTimes(1);
    expect(h.onCommit).toHaveBeenCalledWith("next");

    h.cleanup();
  });

  it("reads clientWidth once per mouse drag, deduplicates data-sliding, and clears selection only on horizontal lock", () => {
    const h = setupSwipeHarness(500);

    h.gestureTarget.dispatch("mousedown", {
      button: 0,
      detail: 1,
      clientX: 400,
      clientY: 200,
      target: { closest: () => null },
    });
    expect(h.widthReadSpy).toHaveBeenCalledTimes(1);

    const preventDefault = vi.fn();
    for (const x of [360, 320, 280, 240]) {
      h.mockWindowTarget.dispatch("mousemove", {
        buttons: 1,
        clientX: x,
        clientY: 200,
        preventDefault,
      });
    }

    expect(h.widthReadSpy).toHaveBeenCalledTimes(1);
    expect(h.setAttribute).toHaveBeenCalledTimes(1);
    expect(h.setAttribute).toHaveBeenLastCalledWith("data-sliding", "next");
    expect(h.removeAllRanges).toHaveBeenCalledTimes(1);

    h.mockWindowTarget.dispatch("mouseup", {});
    expect(h.widthReadSpy).toHaveBeenCalledTimes(1);
    expect(h.onCommit).toHaveBeenCalledWith("next");

    h.cleanup();
  });

  it("interrupts an in-flight touch animation and drags from the live offset without jumping", () => {
    const h = setupSwipeHarness(400, { animating: true, liveX: -200 });

    h.gestureTarget.dispatch("touchstart", {
      touches: [{ clientX: 300, clientY: 200 }],
    });
    expect(h.onInterruptAnimation).toHaveBeenCalledTimes(1);
    expect(h.isAnimatingRef.current).toBe(false);
    expect(h.track.style.transition).toBe("none");
    expect(h.track.style.transform).toBe("translate3d(-200px, 0, 0)");

    // Axis is locked horizontal immediately: even a tiny move tracks from liveX.
    h.gestureTarget.dispatch("touchmove", {
      touches: [{ clientX: 295, clientY: 200 }],
      cancelable: true,
      preventDefault: vi.fn(),
    });
    expect(h.track.style.transform).toBe("translate3d(-205px, 0, 0)");

    h.gestureTarget.dispatch("touchmove", {
      touches: [{ clientX: 260, clientY: 200 }],
      cancelable: true,
      preventDefault: vi.fn(),
    });
    // totalDx = liveX (-200) + drag delta (-40) = -240
    expect(h.track.style.transform).toBe("translate3d(-240px, 0, 0)");

    h.gestureTarget.dispatch("touchend", {});
    expect(h.onCommit).toHaveBeenCalledWith("next");

    h.cleanup();
  });

  it("interrupts an in-flight mouse animation and commits cleanly", () => {
    const h = setupSwipeHarness(400, { animating: true, liveX: 180 });

    h.gestureTarget.dispatch("mousedown", {
      button: 0,
      detail: 1,
      clientX: 200,
      clientY: 200,
      target: { closest: () => null },
    });
    expect(h.onInterruptAnimation).toHaveBeenCalledTimes(1);
    expect(h.isAnimatingRef.current).toBe(false);
    expect(h.track.style.transition).toBe("none");
    expect(h.track.style.transform).toBe("translate3d(180px, 0, 0)");

    h.mockWindowTarget.dispatch("mousemove", {
      buttons: 1,
      clientX: 260,
      clientY: 200,
      preventDefault: vi.fn(),
    });
    // totalDx = liveX (180) + drag delta (60) = 240, 1:1 while hasPrev allows it
    expect(h.track.style.transform).toBe("translate3d(240px, 0, 0)");

    h.mockWindowTarget.dispatch("mouseup", {});
    expect(h.onCommit).toHaveBeenCalledWith("prev");

    h.cleanup();
  });

  it("drops touchstart on interactive targets even while animating", () => {
    const h = setupSwipeHarness(400, { animating: true, liveX: -200 });

    h.gestureTarget.dispatch("touchstart", {
      touches: [{ clientX: 300, clientY: 200 }],
      target: { closest: () => ({}) },
    });
    expect(h.onInterruptAnimation).not.toHaveBeenCalled();
    expect(h.isAnimatingRef.current).toBe(true);

    h.cleanup();
  });
});

describe("ModalDialogShell rAF scroll batching", () => {
  it("coalesces multiple scroll events into one layout read and one --scroll-ratio write per animation frame", () => {
    let nextId = 1;
    const queued = new Map<number, FrameRequestCallback>();
    const requestFrame = vi.fn((cb: FrameRequestCallback) => {
      const id = nextId++;
      queued.set(id, cb);
      return id;
    });
    const cancelFrame = vi.fn((id: number) => {
      queued.delete(id);
    });

    let scrollTop = 0;
    const readScrollHeight = vi.fn(() => 1000);
    const readClientHeight = vi.fn(() => 200);
    const readScrollTop = vi.fn(() => scrollTop);
    const setProperty = vi.fn();

    const scrollRafRef = { current: null as number | null };
    const scrollRef = {
      current: {
        get scrollHeight() {
          return readScrollHeight();
        },
        get clientHeight() {
          return readClientHeight();
        },
        get scrollTop() {
          return readScrollTop();
        },
      },
    };
    const ringRef = {
      current: {
        style: { setProperty },
      },
    };

    // Rapid burst of 4 scroll events before the animation frame runs
    for (const pos of [50, 150, 300, 400]) {
      scrollTop = pos;
      scheduleModalScrollUpdate(scrollRafRef, scrollRef, ringRef, requestFrame);
    }

    expect(requestFrame).toHaveBeenCalledTimes(1);
    expect(readScrollHeight).not.toHaveBeenCalled();
    expect(setProperty).not.toHaveBeenCalled();

    // Flush the single animation frame -> reads latest scrollTop (400 / 800 = 0.5)
    const [firstId, firstCb] = Array.from(queued.entries())[0];
    queued.delete(firstId);
    firstCb(16);

    expect(scrollRafRef.current).toBeNull();
    expect(readScrollHeight).toHaveBeenCalledTimes(1);
    expect(readClientHeight).toHaveBeenCalledTimes(1);
    expect(setProperty).toHaveBeenCalledTimes(1);
    expect(setProperty).toHaveBeenLastCalledWith("--scroll-ratio", "0.5");

    // Subsequent scroll after frame completes schedules a new frame and clamps at bottom
    scrollTop = 800;
    scheduleModalScrollUpdate(scrollRafRef, scrollRef, ringRef, requestFrame);
    expect(requestFrame).toHaveBeenCalledTimes(2);

    const [secondId, secondCb] = Array.from(queued.entries())[0];
    queued.delete(secondId);
    secondCb(32);

    expect(setProperty).toHaveBeenCalledTimes(2);
    expect(setProperty).toHaveBeenLastCalledWith("--scroll-ratio", "1.005");

    // Cancel pending frame on slide commit / modal close so stale scroll never overwrites reset
    scrollTop = 600;
    scheduleModalScrollUpdate(scrollRafRef, scrollRef, ringRef, requestFrame);
    expect(scrollRafRef.current).not.toBeNull();
    cancelModalScrollUpdate(scrollRafRef, cancelFrame);
    expect(cancelFrame).toHaveBeenCalledTimes(1);
    expect(scrollRafRef.current).toBeNull();
    expect(queued.size).toBe(0);
    expect(setProperty).toHaveBeenCalledTimes(2);
  });
});

describe("isInteractiveSwipeTarget", () => {
  it("identifies button and form control targets while allowing non-interactive swipe surfaces", () => {
    const buttonTarget = {
      closest: (selector: string) =>
        selector.includes("button") ? ({} as Element) : null,
    } as unknown as EventTarget;
    const bodyTarget = {
      closest: () => null,
    } as unknown as EventTarget;

    expect(isInteractiveSwipeTarget(buttonTarget)).toBe(true);
    expect(isInteractiveSwipeTarget(bodyTarget)).toBe(false);
    expect(isInteractiveSwipeTarget(null)).toBe(false);
    expect(isInteractiveSwipeTarget({} as EventTarget)).toBe(false);
  });
});

describe("resolvePostNavFocusTarget", () => {
  it("preserves focus on the activated direction when still enabled", () => {
    expect(resolvePostNavFocusTarget("next", true, true)).toBe("next");
    expect(resolvePostNavFocusTarget("prev", true, true)).toBe("prev");
  });

  it("moves focus to the sibling navigation button when hitting a deck boundary", () => {
    expect(resolvePostNavFocusTarget("prev", false, true)).toBe("next");
    expect(resolvePostNavFocusTarget("next", true, false)).toBe("prev");
  });

  it("falls back to close button when neither navigation direction is available", () => {
    expect(resolvePostNavFocusTarget("prev", false, false)).toBe("close");
    expect(resolvePostNavFocusTarget("next", false, false)).toBe("close");
  });
});

describe("readCurrentTranslateX", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  const makeEl = (inlineTransform = "") =>
    ({ style: { transform: inlineTransform } }) as unknown as HTMLElement;

  it("parses matrix() computed transforms", () => {
    globalThis.window = {
      getComputedStyle: () => ({
        transform: "matrix(1, 0, 0, 1, -250.5, 0)",
      }),
    } as unknown as Window & typeof globalThis;
    expect(readCurrentTranslateX(makeEl())).toBe(-250.5);
  });

  it("parses matrix3d() computed transforms (tx at index 12)", () => {
    globalThis.window = {
      getComputedStyle: () => ({
        transform:
          "matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 123.5, -40, 0, 1)",
      }),
    } as unknown as Window & typeof globalThis;
    expect(readCurrentTranslateX(makeEl())).toBe(123.5);
  });

  it("returns 0 for 'none', non-finite values, and null elements", () => {
    globalThis.window = {
      getComputedStyle: () => ({ transform: "none" }),
    } as unknown as Window & typeof globalThis;
    expect(readCurrentTranslateX(makeEl("translate3d(50px, 0, 0)"))).toBe(0);

    globalThis.window = {
      getComputedStyle: () => ({ transform: "matrix(1, 0, 0, 1, foo, 0)" }),
    } as unknown as Window & typeof globalThis;
    expect(readCurrentTranslateX(makeEl())).toBe(0);

    expect(readCurrentTranslateX(null)).toBe(0);
  });

  it("falls back to inline translate3d/translateX when getComputedStyle is unavailable", () => {
    globalThis.window = {} as Window & typeof globalThis;
    expect(readCurrentTranslateX(makeEl("translate3d(120px, 0, 0)"))).toBe(120);
    expect(readCurrentTranslateX(makeEl("translateX(-45px)"))).toBe(-45);
    expect(readCurrentTranslateX(makeEl())).toBe(0);
  });

  it("falls back to inline transform when the computed style is empty", () => {
    globalThis.window = {
      getComputedStyle: () => ({ transform: "" }),
    } as unknown as Window & typeof globalThis;
    expect(readCurrentTranslateX(makeEl("translate3d(70px, 0, 0)"))).toBe(70);
  });
});
