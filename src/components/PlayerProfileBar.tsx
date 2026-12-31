import {
  ArrowUpRight,
  ChevronDown,
  Loader2,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import {
  formatCombatPowerKorean,
  formatDojangTime,
  type CharacterLookupResult,
} from "@/lib/characterWorkerApi";
import { PERSONA_GROUP_LABEL } from "@/lib/labels";
import {
  KNOWN_JOB_NAMES,
  PLAY_STYLE_TAGS,
  PROGRESSION_TIERS,
  hasActiveProfile,
  type PlayStyleTag,
  type PlayerProfile,
  type ProgressionTier,
} from "@/lib/playerProfile";

interface PlayerProfileBarProps {
  profile: PlayerProfile;
  enabled: boolean;
  compact?: boolean;
  onChangeProfile: (next: PlayerProfile) => void;
  onToggleEnabled: () => void;
  onReset: () => void;
  /** Controlled open state. When provided with onOpenChange, the component stays controlled. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** When true, hides the standalone trigger button row. Only the panel and active controls render. */
  hideTrigger?: boolean;
}

function buildProfileSummaryParts(profile: PlayerProfile): string[] {
  const parts: string[] = [];
  if (profile.tier) parts.push(PERSONA_GROUP_LABEL[profile.tier]);
  for (const style of profile.playStyles) {
    parts.push(PERSONA_GROUP_LABEL[style]);
  }
  if (profile.mainJob.trim()) {
    parts.push(profile.mainJob.trim());
  }
  return parts;
}

export function PlayerProfileBar({
  profile,
  enabled,
  compact = false,
  onChangeProfile,
  onToggleEnabled,
  onReset,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: PlayerProfileBarProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined && onOpenChange !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = isControlled ? onOpenChange : setInternalOpen;
  const [nickname, setNickname] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResult, setLookupResult] =
    useState<CharacterLookupResult | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const panelId = useId();
  const nicknameInputId = useId();
  const jobInputId = useId();
  const jobDatalistId = useId();

  const active = hasActiveProfile(profile);
  const summaryParts = buildProfileSummaryParts(profile);

  const handleSelectTier = (tier: ProgressionTier) => {
    onChangeProfile({
      ...profile,
      tier: profile.tier === tier ? null : tier,
    });
  };

  const handleTogglePlayStyle = (tag: PlayStyleTag) => {
    const exists = profile.playStyles.includes(tag);
    const nextStyles = exists
      ? profile.playStyles.filter((t) => t !== tag)
      : [...profile.playStyles, tag];
    onChangeProfile({
      ...profile,
      playStyles: nextStyles,
    });
  };

  const handleMainJobChange = (value: string) => {
    onChangeProfile({
      ...profile,
      mainJob: value,
    });
  };

  const handleJobKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    if (profile.mainJob) {
      handleMainJobChange("");
    } else {
      setOpen(false);
    }
  };

  const handleReset = () => {
    setNickname("");
    setLookupResult(null);
    setLookupError(null);
    onReset();
    setOpen(false);
  };

  const handleCharacterLookup = async () => {
    const trimmed = nickname.trim();
    if (!trimmed) {
      setLookupError("캐릭터 닉네임을 입력해 주세요.");
      return;
    }

    setLookupLoading(true);
    setLookupError(null);

    try {
      const response = await fetch(
        `/api/character?name=${encodeURIComponent(trimmed)}`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
        },
      );
      const payload = (await response.json().catch(() => null)) as
        | (CharacterLookupResult & { error?: string; configured?: boolean })
        | { error?: string; configured?: boolean }
        | null;

      if (!response.ok || !payload || !("inferredTier" in payload)) {
        if (response.status === 503 && payload?.configured === false) {
          setLookupError(
            "캐릭터 자동 조회가 아직 설정되지 않았습니다. 아래에서 직접 선택해 주세요.",
          );
        } else if (response.status === 503) {
          setLookupError(
            payload?.error ||
              "메이플스토리 Open API 점검 중입니다. 아래에서 직접 선택해 주세요.",
          );
        } else if (response.status === 404) {
          setLookupError(
            payload?.error ||
              "캐릭터를 찾을 수 없습니다. 닉네임을 확인하거나 아래에서 직접 선택해 주세요.",
          );
        } else if (response.status === 429) {
          setLookupError(
            payload?.error || "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
          );
        } else {
          setLookupError(
            payload?.error ||
              "캐릭터 정보를 불러오지 못했습니다. 아래에서 직접 선택해 주세요.",
          );
        }
        return;
      }

      setLookupResult(payload);
      setLookupError(null);
      onChangeProfile({
        ...profile,
        mainJob: payload.resolvedJobName || payload.characterClass || profile.mainJob,
        tier: payload.inferredTier,
      });
    } catch {
      setLookupError(
        "네트워크 오류로 캐릭터 정보를 불러오지 못했습니다. 아래에서 직접 선택해 주세요.",
      );
    } finally {
      setLookupLoading(false);
    }
  };

  const handleNicknameKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!lookupLoading) {
        void handleCharacterLookup();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (nickname) {
        setNickname("");
        setLookupError(null);
      } else {
        setOpen(false);
      }
    }
  };

  const formattedCombatPower = lookupResult
    ? formatCombatPowerKorean(lookupResult.combatPower)
    : null;
  const unionSummary = lookupResult?.union ?? null;
  const dojangSummary = lookupResult?.dojang ?? null;
  const symbolSummaries = lookupResult?.symbols ?? [];
  const formattedDojangTime = dojangSummary
    ? formatDojangTime(dojangSummary.bestTimeSeconds)
    : null;
  const symbolIcons = symbolSummaries
    .filter((symbol) => Boolean(symbol.icon))
    .slice(0, 6);
  const battlePractice = lookupResult?.battlePractice ?? null;
  const formattedBattleDps = battlePractice
    ? formatCombatPowerKorean(battlePractice.totalDps)
    : null;
  const battlePracticeTitle =
    battlePractice && battlePractice.topSkills.length > 0
      ? battlePractice.topSkills
          .map(
            (skill) =>
              `${skill.name}${skill.damagePercent ? ` ${skill.damagePercent}` : ""}`,
          )
          .join(", ")
      : undefined;
  const hasExtendedSummary = Boolean(
    unionSummary ||
      dojangSummary ||
      symbolSummaries.length > 0 ||
      battlePractice,
  );

  if (hideTrigger && !active && !open) {
    return null;
  }

  return (
    <div
      className={compact ? "mt-2 space-y-2" : "mt-2.5 space-y-2"}
      aria-label="플레이어 맞춤 랭킹 설정"
    >
      {/* Compact single-row summary & controls */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {!hideTrigger && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen(!open)}
            data-profile-active={active && enabled ? "true" : "false"}
            className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 font-semibold transition-colors ${
              active && enabled
                ? "border-[var(--accent)] bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                : "border-[var(--border-control)] bg-[var(--bg-inset)] text-[var(--ink-primary)] hover:bg-[var(--pill-hover)]"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="max-w-[14rem] truncate sm:max-w-[22rem]">
              {active ? summaryParts.join(" · ") : "내 프로필 맞춤 정렬"}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                open ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>
        )}

        {active && (
          <>
            <div
              role="group"
              aria-label="정렬 기준 전환"
              className="inline-flex h-8 items-center rounded-lg border border-[var(--border-control)] bg-[var(--bg-inset)] p-0.5"
            >
              <button
                type="button"
                aria-pressed={enabled}
                onClick={() => {
                  if (!enabled) onToggleEnabled();
                }}
                className={`h-full cursor-pointer rounded-md px-2.5 text-xs font-semibold transition-colors ${
                  enabled
                    ? "bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                    : "ui-ink-muted hover:ui-ink"
                }`}
              >
                맞춤순
              </button>
              <button
                type="button"
                aria-pressed={!enabled}
                onClick={() => {
                  if (enabled) onToggleEnabled();
                }}
                className={`h-full cursor-pointer rounded-md px-2.5 text-xs font-semibold transition-colors ${
                  !enabled
                    ? "bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                    : "ui-ink-muted hover:ui-ink"
                }`}
              >
                기본순
              </button>
            </div>

            <button
              type="button"
              onClick={handleReset}
              aria-label="프로필 초기화"
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium ui-ink-muted transition-colors hover:bg-[var(--pill-bg)] hover:text-[var(--ink-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>초기화</span>
            </button>
          </>
        )}
      </div>

      {/* Expandable compact profile selector panel */}
      {open && (
        <div
          id={panelId}
          className="ui-panel-reveal rounded-xl border border-[var(--line)] bg-[var(--bg-card)] p-3.5 sm:p-4 shadow-sm space-y-3"
        >
          {/* Character nickname auto-fill row */}
          <div className="space-y-1.5 border-b ui-divider pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor={nicknameInputId}
                className="text-[11px] font-semibold ui-ink-muted"
              >
                닉네임으로 자동 채우기{" "}
                <span className="font-normal">(직업 · 스펙 구간 자동 입력)</span>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative min-w-[11rem] flex-1 sm:max-w-[16rem]">
                <input
                  id={nicknameInputId}
                  type="text"
                  value={nickname}
                  onChange={(e) => {
                    setNickname(e.target.value);
                    if (lookupError) setLookupError(null);
                  }}
                  onKeyDown={handleNicknameKeyDown}
                  placeholder="캐릭터 닉네임 입력"
                  maxLength={24}
                  disabled={lookupLoading}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="h-10 w-full rounded-lg border border-[var(--border-control)] bg-[var(--bg-inset)] pl-2.5 pr-7 text-base sm:h-8 sm:text-xs ui-ink outline-none placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:shadow-[0_0_0_2px_var(--accent-glow)] disabled:opacity-60"
                />
                {nickname && !lookupLoading && (
                  <button
                    type="button"
                    aria-label="닉네임 입력 지우기"
                    onClick={() => {
                      setNickname("");
                      setLookupError(null);
                    }}
                    className="ui-hit-44 absolute right-1 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--ink-muted)] hover:bg-[var(--pill-bg)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleCharacterLookup()}
                disabled={lookupLoading}
                className="inline-flex h-10 sm:h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--pill-active-bg)] px-3 text-xs font-semibold text-[var(--pill-active-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {lookupLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className="inline-grid [&>*]:col-start-1 [&>*]:row-start-1">
                  <span className={lookupLoading ? "invisible" : undefined}>
                    불러오기
                  </span>
                  <span
                    className={lookupLoading ? undefined : "invisible"}
                    aria-hidden={!lookupLoading}
                  >
                    조회 중...
                  </span>
                </span>
              </button>
            </div>

            {lookupResult && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-lg border border-[var(--border-control)] bg-[var(--bg-inset)] px-2.5 py-1.5 text-[11px] ui-ink"
              >
                {lookupResult.characterImageUrl && (
                  <img
                    src={lookupResult.characterImageUrl}
                    alt={`${lookupResult.characterName} 캐릭터`}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="h-14 w-14 shrink-0 rounded-md border border-[var(--border-control)] bg-[var(--bg-card)] object-contain"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold">
                      Lv.{lookupResult.characterLevel} {lookupResult.worldName} ·{" "}
                      {lookupResult.resolvedJobName || lookupResult.characterClass}
                    </span>
                    {formattedCombatPower && (
                      <span className="ui-ink-muted">
                        전투력 {formattedCombatPower}
                      </span>
                    )}
                    {lookupResult.resolvedJobSlug && (
                      <a
                        href={`/jobs/${lookupResult.resolvedJobSlug}`}
                        className="inline-flex items-center gap-0.5 font-semibold text-[var(--accent)] hover:underline"
                      >
                        <span>직업 변경 내역</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                  {hasExtendedSummary && (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 ui-ink-muted">
                      {unionSummary && (
                        <span
                          title={
                            unionSummary.raiderStats.length > 0
                              ? unionSummary.raiderStats.join(", ")
                              : undefined
                          }
                        >
                          유니온 Lv.{unionSummary.level.toLocaleString("ko-KR")}
                          {unionSummary.grade ? ` ${unionSummary.grade}` : ""}
                          {unionSummary.artifactLevel !== null
                            ? ` · 아티팩트 Lv.${unionSummary.artifactLevel}`
                            : ""}
                        </span>
                      )}
                      {dojangSummary && (
                        <span>
                          무릉 {dojangSummary.bestFloor}층
                          {formattedDojangTime ? ` (${formattedDojangTime})` : ""}
                        </span>
                      )}
                      {symbolSummaries.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <span>심볼 {symbolSummaries.length}종</span>
                          {symbolIcons.map((symbol) => (
                            <img
                              key={symbol.name}
                              src={symbol.icon ?? undefined}
                              alt=""
                              title={`${symbol.name} Lv.${symbol.level}`}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="h-4 w-4 object-contain"
                            />
                          ))}
                        </span>
                      )}
                      {battlePractice && (
                        <span title={battlePracticeTitle}>
                          연무장{" "}
                          {formattedBattleDps
                            ? `DPS ${formattedBattleDps}`
                            : "기록 있음"}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {lookupError && (
              <p
                role="alert"
                className="text-[11px] font-medium text-[var(--tone-warning)]"
              >
                {lookupError}
              </p>
            )}
          </div>

          <div className="grid gap-3 md:grid-cols-[auto_auto_minmax(12rem,1fr)] md:items-start md:gap-x-5">
            {/* Progression tier (single select) */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold ui-ink-muted">
                스펙 구간
              </div>
              <div
                role="group"
                aria-label="스펙 구간 선택"
                className="flex flex-wrap gap-1.5"
              >
                {PROGRESSION_TIERS.map((tier) => {
                  const selected = profile.tier === tier;
                  return (
                    <button
                      key={tier}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleSelectTier(tier)}
                      className={`h-8 cursor-pointer rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                        selected
                          ? "bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                          : "bg-[var(--pill-bg)] text-[var(--pill-ink)] hover:bg-[var(--pill-hover)]"
                      }`}
                    >
                      {PERSONA_GROUP_LABEL[tier]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Play-style tags (multi select) */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold ui-ink-muted">
                플레이 성향 <span className="font-normal">(복수 선택)</span>
              </div>
              <div
                role="group"
                aria-label="플레이 성향 선택"
                className="flex flex-wrap gap-1.5"
              >
                {PLAY_STYLE_TAGS.map((tag) => {
                  const selected = profile.playStyles.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleTogglePlayStyle(tag)}
                      className={`h-8 cursor-pointer rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                        selected
                          ? "bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                          : "bg-[var(--pill-bg)] text-[var(--pill-ink)] hover:bg-[var(--pill-hover)]"
                      }`}
                    >
                      {PERSONA_GROUP_LABEL[tag]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Main job input */}
            <div className="space-y-1.5">
              <label
                htmlFor={jobInputId}
                className="block text-[11px] font-semibold ui-ink-muted"
              >
                주력 직업 <span className="font-normal">(약어 지원)</span>
              </label>
              <div className="relative">
                <input
                  id={jobInputId}
                  type="text"
                  list={jobDatalistId}
                  value={profile.mainJob}
                  onChange={(e) => handleMainJobChange(e.target.value)}
                  onKeyDown={handleJobKeyDown}
                  placeholder="예: 보마, 메카닉, 윈브"
                  maxLength={60}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="h-10 w-full rounded-lg border border-[var(--border-control)] bg-[var(--bg-inset)] pl-2.5 pr-7 text-base sm:h-8 sm:text-xs ui-ink outline-none placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:shadow-[0_0_0_2px_var(--accent-glow)]"
                />
                {profile.mainJob && (
                  <button
                    type="button"
                    aria-label="주력 직업 지우기"
                    onClick={() => handleMainJobChange("")}
                    className="ui-hit-44 absolute right-1 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--ink-muted)] hover:bg-[var(--pill-bg)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
                <datalist id={jobDatalistId}>
                  {KNOWN_JOB_NAMES.map((job) => (
                    <option key={job} value={job} />
                  ))}
                </datalist>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t ui-divider pt-2.5 text-[11px] ui-ink-muted">
            <span>
              선택한 프로필은 이 브라우저에만 저장되며 로그인 없이 맞춤 순서를 적용합니다.
            </span>
            <div className="flex items-center gap-2">
              {active && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium ui-ink-muted hover:bg-[var(--pill-bg)] hover:text-[var(--ink-primary)]"
                >
                  초기화
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="cursor-pointer rounded-md bg-[var(--pill-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--pill-ink)] hover:bg-[var(--pill-hover)]"
              >
                완료
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
