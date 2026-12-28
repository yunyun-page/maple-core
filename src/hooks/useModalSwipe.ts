import { useEffect, useRef } from "react";
import type { RefObject } from "react";

export const SWIPE_CONFIG = {
  EDGE_GUARD_PX: 16,
  LOCK_DISTANCE_PX: 14,
  HORIZONTAL_LOCK_RATIO: 1.8,
  MIN_COMMIT_DISTANCE_PX: 88,
  MIN_COMMIT_WIDTH_RATIO: 0.24,
  FLICK_MIN_DISTANCE_PX: 64,
  FLICK_MIN_VELOCITY_PX_MS: 0.55,
  FLICK_HORIZONTAL_RATIO: 2.2,
  STILL_THRESHOLD_MS: 50,
} as const;

export type SwipeAxis = "horizontal" | "vertical" | null;
export type SwipeDirection = "prev" | "next";
export type SwipeCommitAction = SwipeDirection | "cancel";

export interface EvaluateSwipeParams {
  dx: number;
  dy: number;
  elapsedMs: number;
  containerWidth: number;
  axis: SwipeAxis;
  hasPrev: boolean;
  hasNext: boolean;
  /** Signed instantaneous velocity in px/ms (positive = right/prev, negative = left/next). */
  velocityX?: number;
  /** ms elapsed between the last move event and the release. */
  lastMoveGapMs?: number;
}

export function evaluateSwipeGesture({
  dx,
  dy,
  elapsedMs,
  containerWidth,
  axis,
  hasPrev,
  hasNext,
  velocityX,
  lastMoveGapMs,
}: EvaluateSwipeParams): SwipeDirection | null {
  if (axis !== "horizontal" || dx === 0) return null;

  const direction: SwipeDirection = dx > 0 ? "prev" : "next";
  if (direction === "prev" && !hasPrev) return null;
  if (direction === "next" && !hasNext) return null;

  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const distanceThreshold = Math.max(
    SWIPE_CONFIG.MIN_COMMIT_DISTANCE_PX,
    containerWidth * SWIPE_CONFIG.MIN_COMMIT_WIDTH_RATIO,
  );

  let signedVelocity: number;
  if (velocityX !== undefined) {
    signedVelocity =
      lastMoveGapMs !== undefined &&
      lastMoveGapMs > SWIPE_CONFIG.STILL_THRESHOLD_MS
        ? 0
        : velocityX;
  } else {
    // Backwards-compatible fallback: average velocity over the whole gesture.
    signedVelocity = elapsedMs > 0 ? dx / elapsedMs : 0;
  }

  // Opposite-direction flick cancels the commit even past the distance threshold.
  if (
    signedVelocity !== 0 &&
    Math.sign(signedVelocity) !== Math.sign(dx) &&
    Math.abs(signedVelocity) >= 0.2
  ) {
    return null;
  }

  const isDistanceCommit = absX >= distanceThreshold;
  const isFlickCommit =
    absX >= SWIPE_CONFIG.FLICK_MIN_DISTANCE_PX &&
    Math.abs(signedVelocity) >= SWIPE_CONFIG.FLICK_MIN_VELOCITY_PX_MS &&
    Math.sign(signedVelocity) === Math.sign(dx) &&
    absX > absY * SWIPE_CONFIG.FLICK_HORIZONTAL_RATIO;

  return isDistanceCommit || isFlickCommit ? direction : null;
}

export function rubberband(
  overshoot: number,
  dim: number,
  constant = 0.55,
): number {
  if (overshoot === 0 || dim <= 0) return 0;
  return (
    (overshoot * dim * constant) / (dim + constant * Math.abs(overshoot))
  );
}

export function computeDampedDragX(
  dx: number,
  hasPrev: boolean,
  hasNext: boolean,
  maxDistance = 420,
): number {
  const canMoveInDirection = (dx > 0 && hasPrev) || (dx < 0 && hasNext);
  if (canMoveInDirection) {
    return Math.max(-maxDistance, Math.min(maxDistance, dx));
  }
  return rubberband(dx, Math.max(1, maxDistance), 0.55);
}

export function readCurrentTranslateX(el: HTMLElement | null): number {
  if (!el) return 0;

  const parse = (value: string | null | undefined): number => {
    if (!value || value === "none") return 0;

    const matrix3dMatch = value.match(/^matrix3d\(([^)]+)\)$/);
    if (matrix3dMatch) {
      const parts = matrix3dMatch[1]
        .split(",")
        .map((part) => Number(part.trim()));
      if (parts.length !== 16) return 0;
      return Number.isFinite(parts[12]) ? parts[12] : 0;
    }

    const matrixMatch = value.match(/^matrix\(([^)]+)\)$/);
    if (matrixMatch) {
      const parts = matrixMatch[1]
        .split(",")
        .map((part) => Number(part.trim()));
      if (parts.length !== 6) return 0;
      return Number.isFinite(parts[4]) ? parts[4] : 0;
    }

    const translate3dMatch = value.match(
      /^translate3d\(\s*(-?\d+(?:\.\d+)?)(?:px)?/,
    );
    if (translate3dMatch) {
      const tx = Number(translate3dMatch[1]);
      return Number.isFinite(tx) ? tx : 0;
    }

    const translateXMatch = value.match(
      /^translateX\(\s*(-?\d+(?:\.\d+)?)(?:px)?\s*\)$/,
    );
    if (translateXMatch) {
      const tx = Number(translateXMatch[1]);
      return Number.isFinite(tx) ? tx : 0;
    }

    return 0;
  };

  let computed: string | null | undefined;
  if (
    typeof window !== "undefined" &&
    typeof window.getComputedStyle === "function"
  ) {
    try {
      computed = window.getComputedStyle(el).transform;
    } catch {
      computed = undefined;
    }
  }

  if (computed) {
    return parse(computed);
  }
  return parse(el.style?.transform);
}

export function isInteractiveSwipeTarget(
  target: EventTarget | null,
  selector = "button, input, textarea, select",
): boolean {
  if (
    !target ||
    typeof (target as { closest?: unknown }).closest !== "function"
  ) {
    return false;
  }
  return Boolean((target as Element).closest(selector));
}

interface UseModalDeckSwipeOptions {
  enabled: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  stageRef: RefObject<HTMLElement | null>;
  gestureTargetRef?: RefObject<HTMLElement | null>;
  trackRef: RefObject<HTMLElement | null>;
  isAnimatingRef: RefObject<boolean>;
  onDragStart?: () => void;
  onInterruptAnimation?: () => void;
  onCommit: (action: SwipeCommitAction) => void;
}

interface TouchTrackState {
  active: boolean;
  startX: number;
  startY: number;
  startTime: number;
  axis: SwipeAxis;
  lastDx: number;
  lastDy: number;
  stageWidth: number;
  slidingDir: SwipeDirection | null;
  baseOffsetX: number;
  lastMoveX: number;
  lastMoveTime: number;
  velocityX: number;
}

export interface AttachModalDeckSwipeParams {
  gestureTarget: HTMLElement;
  stageRef: RefObject<HTMLElement | null>;
  trackRef: RefObject<HTMLElement | null>;
  isAnimatingRef: RefObject<boolean>;
  navRef: RefObject<{ hasPrev: boolean; hasNext: boolean }>;
  callbacksRef: RefObject<{
    onDragStart?: () => void;
    onInterruptAnimation?: () => void;
    onCommit: (action: SwipeCommitAction) => void;
  }>;
}

export function attachModalDeckSwipe({
  gestureTarget,
  stageRef,
  trackRef,
  isAnimatingRef,
  navRef,
  callbacksRef,
}: AttachModalDeckSwipeParams): () => void {
  const getStageWidth = () =>
    stageRef.current?.clientWidth || gestureTarget.clientWidth || 360;

  const state: TouchTrackState = {
    active: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    axis: null,
    lastDx: 0,
    lastDy: 0,
    stageWidth: 360,
    slidingDir: null,
    baseOffsetX: 0,
    lastMoveX: 0,
    lastMoveTime: 0,
    velocityX: 0,
  };

  // Horizontal swipe/drag settles on pointerup/touchend, after which the
  // browser fires a compatibility click. Swallow that trailing click so
  // backdrop-click-to-close handlers do not close the modal mid-swipe.
  let suppressClickUntil = 0;
  const suppressNextClick = () => {
    suppressClickUntil = Date.now() + 500;
  };
  const onClickCapture = (e: MouseEvent) => {
    if (Date.now() <= suppressClickUntil) {
      suppressClickUntil = 0;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onTouchStart = (e: TouchEvent) => {
    if (isInteractiveSwipeTarget(e.target)) {
      state.active = false;
      suppressClickUntil = 0;
      return;
    }
    if (e.touches.length !== 1) {
      state.active = false;
      state.slidingDir = null;
      return;
    }
    const touch = e.touches[0];
    const vw = window.innerWidth;
    if (
      vw > 0 &&
      (touch.clientX < SWIPE_CONFIG.EDGE_GUARD_PX ||
        touch.clientX > vw - SWIPE_CONFIG.EDGE_GUARD_PX)
    ) {
      state.active = false;
      state.slidingDir = null;
      return;
    }

    // Interrupt an in-flight slide animation instead of dropping the touch:
    // freeze the track at its live position and continue the drag from there.
    let liveX = 0;
    if (isAnimatingRef.current) {
      liveX = readCurrentTranslateX(trackRef.current);
      callbacksRef.current.onInterruptAnimation?.();
      const track = trackRef.current;
      if (track) {
        track.style.transition = "none";
        track.style.transform = `translate3d(${liveX}px, 0, 0)`;
      }
    }

    state.active = true;
    state.startX = touch.clientX;
    state.startY = touch.clientY;
    state.startTime = Date.now();
    state.baseOffsetX = liveX;
    state.axis = Math.abs(liveX) > 1 ? "horizontal" : null;
    state.lastDx = 0;
    state.lastDy = 0;
    state.stageWidth = getStageWidth();
    state.slidingDir = null;
    state.lastMoveX = touch.clientX;
    state.lastMoveTime = state.startTime;
    state.velocityX = 0;
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!state.active) return;
    if (e.touches.length !== 1) {
      const wasHorizontal = state.axis === "horizontal";
      state.active = false;
      state.slidingDir = null;
      if (wasHorizontal) {
        suppressNextClick();
        callbacksRef.current.onCommit("cancel");
      }
      return;
    }

    const touch = e.touches[0];
    const now = Date.now();
    const stepDx = touch.clientX - state.lastMoveX;
    const dt = now - state.lastMoveTime;
    if (stepDx !== 0) {
      state.velocityX = stepDx / Math.max(dt, 8);
      state.lastMoveX = touch.clientX;
      state.lastMoveTime = now;
    }

    const dx = state.baseOffsetX + (touch.clientX - state.startX);
    const dy = touch.clientY - state.startY;
    state.lastDx = dx;
    state.lastDy = dy;

    if (state.axis === null) {
      if (Math.hypot(dx, dy) < SWIPE_CONFIG.LOCK_DISTANCE_PX) {
        return;
      }
      state.axis =
        Math.abs(dx) > Math.abs(dy) * SWIPE_CONFIG.HORIZONTAL_LOCK_RATIO
          ? "horizontal"
          : "vertical";

      if (state.axis === "horizontal") {
        callbacksRef.current.onDragStart?.();
        if (trackRef.current) {
          trackRef.current.style.transition = "none";
        }
      }
    }

    if (state.axis === "vertical") {
      return;
    }

    if (e.cancelable) {
      e.preventDefault();
    }

    const track = trackRef.current;
    if (track) {
      const { hasPrev: canPrev, hasNext: canNext } = navRef.current;
      const offset = computeDampedDragX(
        dx,
        canPrev,
        canNext,
        state.stageWidth + 16,
      );
      const nextDir: SwipeDirection | null =
        offset < 0 ? "next" : offset > 0 ? "prev" : null;
      if (nextDir && nextDir !== state.slidingDir) {
        state.slidingDir = nextDir;
        track.setAttribute("data-sliding", nextDir);
      }
      track.style.transform = `translate3d(${offset}px, 0, 0)`;
    }
  };

  const onTouchEnd = () => {
    if (!state.active) return;
    const { axis, lastDx, lastDy, startTime, stageWidth } = state;
    state.active = false;
    state.slidingDir = null;

    if (axis !== "horizontal") return;
    suppressNextClick();

    const now = Date.now();
    const elapsedMs = Math.max(1, now - startTime);
    const lastMoveGapMs = Math.max(0, now - state.lastMoveTime);
    const { hasPrev: canPrev, hasNext: canNext } = navRef.current;
    const decision = evaluateSwipeGesture({
      dx: lastDx,
      dy: lastDy,
      elapsedMs,
      containerWidth: stageWidth,
      axis,
      hasPrev: canPrev,
      hasNext: canNext,
      velocityX: state.velocityX,
      lastMoveGapMs,
    });

    callbacksRef.current.onCommit(decision ?? "cancel");
  };

  const onTouchCancel = () => {
    if (!state.active) return;
    const wasHorizontal = state.axis === "horizontal";
    state.active = false;
    state.slidingDir = null;
    if (wasHorizontal) {
      suppressNextClick();
      callbacksRef.current.onCommit("cancel");
    }
  };

  // Desktop mouse horizontal drag swipe
  const mouseState: TouchTrackState = {
    active: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    axis: null,
    lastDx: 0,
    lastDy: 0,
    stageWidth: 360,
    slidingDir: null,
    baseOffsetX: 0,
    lastMoveX: 0,
    lastMoveTime: 0,
    velocityX: 0,
  };

  const finishMouseDrag = () => {
    if (!mouseState.active) return;
    const { axis, lastDx, lastDy, startTime, stageWidth } = mouseState;
    mouseState.active = false;
    mouseState.axis = null;
    mouseState.slidingDir = null;
    if (axis !== "horizontal") return;
    suppressNextClick();

    const now = Date.now();
    const elapsedMs = Math.max(1, now - startTime);
    const lastMoveGapMs = Math.max(0, now - mouseState.lastMoveTime);
    const { hasPrev: canPrev, hasNext: canNext } = navRef.current;
    const decision = evaluateSwipeGesture({
      dx: lastDx,
      dy: lastDy,
      elapsedMs,
      containerWidth: stageWidth,
      axis,
      hasPrev: canPrev,
      hasNext: canNext,
      velocityX: mouseState.velocityX,
      lastMoveGapMs,
    });
    callbacksRef.current.onCommit(decision ?? "cancel");
  };

  const onMouseDown = (e: MouseEvent) => {
    if (mouseState.active) {
      finishMouseDrag();
    }
    if (e.button !== 0 || e.detail > 1) return;
    if (
      isInteractiveSwipeTarget(
        e.target,
        "button, a, input, textarea, select",
      )
    ) {
      suppressClickUntil = 0;
      return;
    }

    // Interrupt an in-flight slide animation instead of dropping the mousedown.
    let liveX = 0;
    if (isAnimatingRef.current) {
      liveX = readCurrentTranslateX(trackRef.current);
      callbacksRef.current.onInterruptAnimation?.();
      const track = trackRef.current;
      if (track) {
        track.style.transition = "none";
        track.style.transform = `translate3d(${liveX}px, 0, 0)`;
      }
    }

    mouseState.active = true;
    mouseState.startX = e.clientX;
    mouseState.startY = e.clientY;
    mouseState.startTime = Date.now();
    mouseState.baseOffsetX = liveX;
    mouseState.axis = Math.abs(liveX) > 1 ? "horizontal" : null;
    mouseState.lastDx = 0;
    mouseState.lastDy = 0;
    mouseState.stageWidth = getStageWidth();
    mouseState.slidingDir = null;
    mouseState.lastMoveX = e.clientX;
    mouseState.lastMoveTime = mouseState.startTime;
    mouseState.velocityX = 0;
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!mouseState.active) return;
    // Primary button already released (e.g. outside viewport, dragstart, or context menu)
    if ((e.buttons & 1) === 0) {
      finishMouseDrag();
      return;
    }

    const now = Date.now();
    const stepDx = e.clientX - mouseState.lastMoveX;
    const dt = now - mouseState.lastMoveTime;
    if (stepDx !== 0) {
      mouseState.velocityX = stepDx / Math.max(dt, 8);
      mouseState.lastMoveX = e.clientX;
      mouseState.lastMoveTime = now;
    }

    const dx = mouseState.baseOffsetX + (e.clientX - mouseState.startX);
    const dy = e.clientY - mouseState.startY;
    mouseState.lastDx = dx;
    mouseState.lastDy = dy;

    if (mouseState.axis === null) {
      if (Math.hypot(dx, dy) < SWIPE_CONFIG.LOCK_DISTANCE_PX) return;
      mouseState.axis =
        Math.abs(dx) > Math.abs(dy) * SWIPE_CONFIG.HORIZONTAL_LOCK_RATIO
          ? "horizontal"
          : "vertical";
      if (mouseState.axis === "vertical") {
        mouseState.active = false;
        mouseState.slidingDir = null;
        return;
      }
      window.getSelection()?.removeAllRanges();
      callbacksRef.current.onDragStart?.();
      if (trackRef.current) {
        trackRef.current.style.transition = "none";
      }
    }

    if (mouseState.axis !== "horizontal") return;
    e.preventDefault();

    const track = trackRef.current;
    if (track) {
      const { hasPrev: canPrev, hasNext: canNext } = navRef.current;
      const offset = computeDampedDragX(
        dx,
        canPrev,
        canNext,
        mouseState.stageWidth + 16,
      );
      const nextDir: SwipeDirection | null =
        offset < 0 ? "next" : offset > 0 ? "prev" : null;
      if (nextDir && nextDir !== mouseState.slidingDir) {
        mouseState.slidingDir = nextDir;
        track.setAttribute("data-sliding", nextDir);
      }
      track.style.transform = `translate3d(${offset}px, 0, 0)`;
    }
  };

  const onDragStart = (e: DragEvent) => {
    if (!mouseState.active) return;
    if (mouseState.axis === "horizontal") {
      e.preventDefault();
    }
    finishMouseDrag();
  };

  const onContextMenu = () => {
    if (mouseState.active) {
      finishMouseDrag();
    }
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      if (mouseState.active) finishMouseDrag();
      if (state.active) onTouchCancel();
    }
  };

  // Trackpad horizontal wheel swipe
  let wheelAccumX = 0;
  let wheelResetTimer: number | null = null;
  let wheelCooldownUntil = 0;

  const onWheel = (e: WheelEvent) => {
    const absX = Math.abs(e.deltaX);
    const absY = Math.abs(e.deltaY);
    if (absX <= absY * 1.6 || absX < 8) return;

    if (e.cancelable) e.preventDefault();

    const now = Date.now();
    if (isAnimatingRef.current || now < wheelCooldownUntil) return;

    wheelAccumX += e.deltaX;
    if (wheelResetTimer !== null) window.clearTimeout(wheelResetTimer);
    wheelResetTimer = window.setTimeout(() => {
      wheelAccumX = 0;
      wheelResetTimer = null;
    }, 160);

    if (Math.abs(wheelAccumX) >= 70) {
      const direction: SwipeDirection = wheelAccumX > 0 ? "next" : "prev";
      wheelAccumX = 0;
      wheelCooldownUntil = now + 450;
      const { hasPrev: canPrev, hasNext: canNext } = navRef.current;
      if (
        (direction === "prev" && canPrev) ||
        (direction === "next" && canNext)
      ) {
        callbacksRef.current.onCommit(direction);
      }
    }
  };

  gestureTarget.addEventListener("touchstart", onTouchStart, { passive: true });
  gestureTarget.addEventListener("touchmove", onTouchMove, { passive: false });
  gestureTarget.addEventListener("touchend", onTouchEnd, { passive: true });
  gestureTarget.addEventListener("touchcancel", onTouchCancel, { passive: true });
  gestureTarget.addEventListener("mousedown", onMouseDown);
  gestureTarget.addEventListener("dragstart", onDragStart);
  gestureTarget.addEventListener("wheel", onWheel, { passive: false });
  gestureTarget.addEventListener("click", onClickCapture, {
    capture: true,
  });
  window.addEventListener("mousemove", onMouseMove);
  window.addEventListener("mouseup", finishMouseDrag);
  window.addEventListener("blur", finishMouseDrag);
  window.addEventListener("contextmenu", onContextMenu);
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    if (wheelResetTimer !== null) window.clearTimeout(wheelResetTimer);
    const hadHorizontalDrag =
      (state.active && state.axis === "horizontal") ||
      (mouseState.active && mouseState.axis === "horizontal");
    state.active = false;
    state.axis = null;
    state.slidingDir = null;
    mouseState.active = false;
    mouseState.axis = null;
    mouseState.slidingDir = null;
    if (hadHorizontalDrag) {
      callbacksRef.current.onCommit("cancel");
    }
    gestureTarget.removeEventListener("touchstart", onTouchStart);
    gestureTarget.removeEventListener("touchmove", onTouchMove);
    gestureTarget.removeEventListener("touchend", onTouchEnd);
    gestureTarget.removeEventListener("touchcancel", onTouchCancel);
    gestureTarget.removeEventListener("mousedown", onMouseDown);
    gestureTarget.removeEventListener("dragstart", onDragStart);
    gestureTarget.removeEventListener("wheel", onWheel);
    gestureTarget.removeEventListener("click", onClickCapture, {
      capture: true,
    });
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", finishMouseDrag);
    window.removeEventListener("blur", finishMouseDrag);
    window.removeEventListener("contextmenu", onContextMenu);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

export function useModalDeckSwipe({
  enabled,
  hasPrev,
  hasNext,
  stageRef,
  gestureTargetRef,
  trackRef,
  isAnimatingRef,
  onDragStart,
  onInterruptAnimation,
  onCommit,
}: UseModalDeckSwipeOptions) {
  const callbacksRef = useRef({ onDragStart, onInterruptAnimation, onCommit });
  callbacksRef.current = { onDragStart, onInterruptAnimation, onCommit };
  const navRef = useRef({ hasPrev, hasNext });
  navRef.current = { hasPrev, hasNext };

  useEffect(() => {
    const gestureTarget = gestureTargetRef?.current ?? stageRef.current;
    if (!enabled || !gestureTarget) return;

    return attachModalDeckSwipe({
      gestureTarget,
      stageRef,
      trackRef,
      isAnimatingRef,
      navRef,
      callbacksRef,
    });
  }, [
    enabled,
    stageRef,
    gestureTargetRef,
    trackRef,
    isAnimatingRef,
  ]);
}
