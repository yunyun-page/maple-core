import { getAllJobNames } from "./jobRegistry";
import type { StorageLike } from "./viewStateRestore";

export const PLAYER_PROFILE_STORAGE_KEY = "maple_patch_player_profile_v1";

export const PROGRESSION_TIERS = ["low_spec", "mid_spec", "high_spec"] as const;
export type ProgressionTier = (typeof PROGRESSION_TIERS)[number];

export const PLAY_STYLE_TAGS = [
  "single_world",
  "multi_world_boss",
  "cosmetic",
] as const;
export type PlayStyleTag = (typeof PLAY_STYLE_TAGS)[number];

export interface PlayerProfile {
  tier: ProgressionTier | null;
  playStyles: PlayStyleTag[];
  mainJob: string;
}

export interface StoredPlayerProfileState {
  profile: PlayerProfile;
  /** True when personalized ranking is active; false temporarily shows global baseScore order. */
  enabled: boolean;
}

export const EMPTY_PLAYER_PROFILE: PlayerProfile = {
  tier: null,
  playStyles: [],
  mainJob: "",
};

export const DEFAULT_PLAYER_PROFILE_STATE: StoredPlayerProfileState = {
  profile: EMPTY_PLAYER_PROFILE,
  enabled: true,
};

/** Canonical MapleStory Korea job names offered as autocomplete hints. */
export const KNOWN_JOB_NAMES: readonly string[] = getAllJobNames();

const PROGRESSION_TIER_SET = new Set<string>(PROGRESSION_TIERS);
const PLAY_STYLE_TAG_SET = new Set<string>(PLAY_STYLE_TAGS);
const MAX_MAIN_JOB_LENGTH = 60;

export function hasActiveProfile(
  profile: PlayerProfile | null | undefined,
): boolean {
  if (!profile) return false;
  return (
    profile.tier !== null ||
    profile.playStyles.length > 0 ||
    profile.mainJob.trim().length > 0
  );
}

export function sanitizePlayerProfile(raw: unknown): PlayerProfile {
  if (!raw || typeof raw !== "object") {
    return { ...EMPTY_PLAYER_PROFILE, playStyles: [] };
  }
  const obj = raw as Partial<Record<keyof PlayerProfile, unknown>>;

  const tier: ProgressionTier | null =
    typeof obj.tier === "string" && PROGRESSION_TIER_SET.has(obj.tier)
      ? (obj.tier as ProgressionTier)
      : null;

  const seenStyles = new Set<PlayStyleTag>();
  const playStyles: PlayStyleTag[] = [];
  if (Array.isArray(obj.playStyles)) {
    for (const entry of obj.playStyles) {
      if (
        typeof entry === "string" &&
        PLAY_STYLE_TAG_SET.has(entry) &&
        !seenStyles.has(entry as PlayStyleTag)
      ) {
        const tag = entry as PlayStyleTag;
        seenStyles.add(tag);
        playStyles.push(tag);
      }
    }
  }

  const mainJob =
    typeof obj.mainJob === "string"
      ? obj.mainJob.trim().slice(0, MAX_MAIN_JOB_LENGTH)
      : "";

  return { tier, playStyles, mainJob };
}

function getDefaultLocalStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadPlayerProfileState(
  storage: StorageLike | null = getDefaultLocalStorage(),
): StoredPlayerProfileState {
  if (!storage) {
    return {
      profile: { ...EMPTY_PLAYER_PROFILE, playStyles: [] },
      enabled: true,
    };
  }
  let raw: string | null = null;
  try {
    raw = storage.getItem(PLAYER_PROFILE_STORAGE_KEY);
  } catch {
    // localStorage unavailable (private mode / blocked storage) — fall back silently.
    return {
      profile: { ...EMPTY_PLAYER_PROFILE, playStyles: [] },
      enabled: true,
    };
  }
  if (!raw) {
    return {
      profile: { ...EMPTY_PLAYER_PROFILE, playStyles: [] },
      enabled: true,
    };
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredPlayerProfileState> | null;
    if (!parsed || typeof parsed !== "object") {
      return {
        profile: { ...EMPTY_PLAYER_PROFILE, playStyles: [] },
        enabled: true,
      };
    }
    // Support both { profile, enabled } and flat PlayerProfile payloads gracefully.
    const rawProfile = "profile" in parsed ? parsed.profile : parsed;
    const profile = sanitizePlayerProfile(rawProfile);
    const enabled = typeof parsed.enabled === "boolean" ? parsed.enabled : true;
    return { profile, enabled };
  } catch {
    return {
      profile: { ...EMPTY_PLAYER_PROFILE, playStyles: [] },
      enabled: true,
    };
  }
}

export function savePlayerProfileState(
  state: StoredPlayerProfileState,
  storage: StorageLike | null = getDefaultLocalStorage(),
): void {
  if (!storage) return;
  try {
    const sanitized: StoredPlayerProfileState = {
      profile: sanitizePlayerProfile(state.profile),
      enabled: Boolean(state.enabled),
    };
    if (!hasActiveProfile(sanitized.profile)) {
      storage.removeItem(PLAYER_PROFILE_STORAGE_KEY);
      return;
    }
    storage.setItem(PLAYER_PROFILE_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // localStorage unavailable (private mode / quota) — skip silently.
  }
}

export function clearPlayerProfileState(
  storage: StorageLike | null = getDefaultLocalStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(PLAYER_PROFILE_STORAGE_KEY);
  } catch {
    // localStorage unavailable — skip silently.
  }
}
