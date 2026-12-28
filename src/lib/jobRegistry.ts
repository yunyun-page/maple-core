import type { JobMeta, JobRole } from "./jobViewTypes";

const OFFICIAL_JOB_BASE_URL = "https://maplestory.nexon.com/Guide/N23Job/View";
const OFFICIAL_ICON_BASE_URL = "https://lwi.nexon.com/maplestory/guide/char_info";
const OFFICIAL_BANNER_BASE_URL =
  "https://lwi.nexon.com/maplestory/guide/char_info/char_view";

export function getOfficialJobUrl(id: number): string {
  return `${OFFICIAL_JOB_BASE_URL}/${id}`;
}

export function getOfficialJobIconUrl(id: number): string {
  return `${OFFICIAL_ICON_BASE_URL}/char${id}.png`;
}

export function getOfficialJobBannerUrl(id: number): string {
  return `${OFFICIAL_BANNER_BASE_URL}/char${id}.jpg`;
}

interface RawJobSeed {
  id: number;
  slug: string;
  name: string;
  aliases: readonly string[];
  branch: string;
  role: JobRole;
  mainStat: string;
  weapon: string;
}

/**
 * Official 48 MapleStory Korea playable jobs extracted from
 * https://maplestory.nexon.com/Guide/N23Job (IDs 1..43, 45..49).
 */
const RAW_JOB_SEEDS: readonly RawJobSeed[] = [
  // 전사 (13)
  {
    id: 1,
    slug: "hero",
    name: "히어로",
    aliases: [],
    branch: "모험가",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "한 손 검, 두 손 검, 한 손 도끼, 두 손 도끼",
  },
  {
    id: 2,
    slug: "paladin",
    name: "팔라딘",
    aliases: ["팔라"],
    branch: "모험가",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "한 손 검, 두 손 검, 한 손 둔기, 두 손 둔기, 방패",
  },
  {
    id: 3,
    slug: "dark-knight",
    name: "다크나이트",
    aliases: ["닼나", "다크 나이트"],
    branch: "모험가",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "창, 폴암",
  },
  {
    id: 4,
    slug: "soul-master",
    name: "소울마스터",
    aliases: ["소마", "소울 마스터"],
    branch: "시그너스 기사단",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "한 손 검, 두 손 검",
  },
  {
    id: 5,
    slug: "mihile",
    name: "미하일",
    aliases: [],
    branch: "시그너스 기사단",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "한 손 검, 방패",
  },
  {
    id: 6,
    slug: "blaster",
    name: "블래스터",
    aliases: ["블래"],
    branch: "레지스탕스",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "건틀렛리볼버 (전용무기)",
  },
  {
    id: 7,
    slug: "demon-slayer",
    name: "데몬 슬레이어",
    aliases: ["데몬슬레이어", "데슬"],
    branch: "데몬",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "한 손 도끼, 한 손 둔기, 포스 실드",
  },
  {
    id: 8,
    slug: "demon-avenger",
    name: "데몬 어벤져",
    aliases: ["데몬어벤져", "데벤", "데벤져"],
    branch: "데몬",
    role: "전사",
    mainStat: "HP",
    weapon: "데스페라도 (전용 무기), 포스 실드",
  },
  {
    id: 9,
    slug: "aran",
    name: "아란",
    aliases: [],
    branch: "영웅",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "폴암",
  },
  {
    id: 10,
    slug: "kaiser",
    name: "카이저",
    aliases: [],
    branch: "노바",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "두 손 검",
  },
  {
    id: 11,
    slug: "adele",
    name: "아델",
    aliases: [],
    branch: "레프",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "튜너 (전용무기)",
  },
  {
    id: 12,
    slug: "zero",
    name: "제로",
    aliases: [],
    branch: "초월자",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "알파 : 태도 (전용무기), 베타 : 대검 (전용무기)",
  },
  {
    id: 48,
    slug: "ren",
    name: "렌",
    aliases: [],
    branch: "아니마",
    role: "전사",
    mainStat: "STR (힘)",
    weapon: "장검 (전용무기)",
  },

  // 마법사 (11)
  {
    id: 13,
    slug: "arch-mage-fp",
    name: "아크메이지(불,독)",
    aliases: ["아크메이지 (불,독)", "아크메이지(불독)", "불독", "불,독"],
    branch: "모험가",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "스태프, 완드",
  },
  {
    id: 14,
    slug: "arch-mage-il",
    name: "아크메이지(썬,콜)",
    aliases: ["아크메이지 (썬,콜)", "아크메이지(썬콜)", "썬콜", "썬,콜"],
    branch: "모험가",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "스태프, 완드",
  },
  {
    id: 15,
    slug: "bishop",
    name: "비숍",
    aliases: [],
    branch: "모험가",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "스태프, 완드",
  },
  {
    id: 16,
    slug: "flame-wizard",
    name: "플레임위자드",
    aliases: ["플위", "플레임 위자드"],
    branch: "시그너스 기사단",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "스태프, 완드",
  },
  {
    id: 17,
    slug: "battle-mage",
    name: "배틀메이지",
    aliases: ["배메", "배틀 메이지"],
    branch: "레지스탕스",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "스태프",
  },
  {
    id: 18,
    slug: "evan",
    name: "에반",
    aliases: [],
    branch: "영웅",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "스태프, 완드",
  },
  {
    id: 19,
    slug: "luminous",
    name: "루미너스",
    aliases: ["루미"],
    branch: "영웅",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "샤이닝로드 (전용무기)",
  },
  {
    id: 20,
    slug: "illium",
    name: "일리움",
    aliases: [],
    branch: "레프",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "매직 건틀렛 (전용무기)",
  },
  {
    id: 21,
    slug: "lara",
    name: "라라",
    aliases: [],
    branch: "아니마",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "완드",
  },
  {
    id: 22,
    slug: "kinesis",
    name: "키네시스",
    aliases: ["키네"],
    branch: "프렌즈 월드",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "ESP 리미터 (전용무기)",
  },
  {
    id: 49,
    slug: "lethe",
    name: "레테",
    aliases: [],
    branch: "마족",
    role: "마법사",
    mainStat: "INT (지력)",
    weapon: "카르타",
  },

  // 궁수 (7)
  {
    id: 23,
    slug: "bowmaster",
    name: "보우마스터",
    aliases: ["보마", "보우 마스터"],
    branch: "모험가",
    role: "궁수",
    mainStat: "DEX (민첩)",
    weapon: "활",
  },
  {
    id: 24,
    slug: "marksman",
    name: "신궁",
    aliases: [],
    branch: "모험가",
    role: "궁수",
    mainStat: "DEX (민첩)",
    weapon: "석궁",
  },
  {
    id: 25,
    slug: "pathfinder",
    name: "패스파인더",
    aliases: ["패파", "패스 파인더"],
    branch: "모험가",
    role: "궁수",
    mainStat: "DEX (민첩)",
    weapon: "에인션트 보우 (전용무기)",
  },
  {
    id: 26,
    slug: "wind-breaker",
    name: "윈드브레이커",
    aliases: ["윈브", "윈드 브레이커"],
    branch: "시그너스 기사단",
    role: "궁수",
    mainStat: "DEX (민첩)",
    weapon: "활",
  },
  {
    id: 27,
    slug: "wild-hunter",
    name: "와일드헌터",
    aliases: ["와헌", "와일드 헌터"],
    branch: "레지스탕스",
    role: "궁수",
    mainStat: "DEX (민첩)",
    weapon: "석궁",
  },
  {
    id: 28,
    slug: "mercedes",
    name: "메르세데스",
    aliases: ["메르"],
    branch: "영웅",
    role: "궁수",
    mainStat: "DEX (민첩)",
    weapon: "듀얼보우건 (전용무기)",
  },
  {
    id: 29,
    slug: "kain",
    name: "카인",
    aliases: [],
    branch: "노바",
    role: "궁수",
    mainStat: "DEX (민첩)",
    weapon: "브레스 슈터 (전용무기)",
  },

  // 도적 (8)
  {
    id: 30,
    slug: "night-lord",
    name: "나이트로드",
    aliases: ["나로", "나이트 로드"],
    branch: "모험가",
    role: "도적",
    mainStat: "LUK (행운)",
    weapon: "표창, 아대",
  },
  {
    id: 31,
    slug: "shadower",
    name: "섀도어",
    aliases: ["섀도", "쉐도어"],
    branch: "모험가",
    role: "도적",
    mainStat: "LUK (행운)",
    weapon: "단검",
  },
  {
    id: 32,
    slug: "dual-blade",
    name: "듀얼블레이드",
    aliases: ["듀블", "듀얼 블레이드", "듀얼블레이더", "듀얼 블레이더"],
    branch: "모험가",
    role: "도적",
    mainStat: "LUK (행운)",
    weapon: "단검, 듀얼블레이드 (전용 보조 무기)",
  },
  {
    id: 33,
    slug: "night-walker",
    name: "나이트워커",
    aliases: ["나워", "나이트 워커"],
    branch: "시그너스 기사단",
    role: "도적",
    mainStat: "LUK (행운)",
    weapon: "표창, 아대",
  },
  {
    id: 35,
    slug: "phantom",
    name: "팬텀",
    aliases: [],
    branch: "영웅",
    role: "도적",
    mainStat: "LUK (행운)",
    weapon: "케인 (전용무기)",
  },
  {
    id: 36,
    slug: "cadena",
    name: "카데나",
    aliases: [],
    branch: "노바",
    role: "도적",
    mainStat: "LUK (행운)",
    weapon: "체인 (전용무기)",
  },
  {
    id: 37,
    slug: "khali",
    name: "칼리",
    aliases: [],
    branch: "레프",
    role: "도적",
    mainStat: "LUK (행운)",
    weapon: "차크람",
  },
  {
    id: 38,
    slug: "hoyoung",
    name: "호영",
    aliases: [],
    branch: "아니마",
    role: "도적",
    mainStat: "LUK (행운)",
    weapon: "부채 (전용무기)",
  },

  // 해적 (8)
  {
    id: 39,
    slug: "viper",
    name: "바이퍼",
    aliases: [],
    branch: "모험가",
    role: "해적",
    mainStat: "STR (힘)",
    weapon: "너클",
  },
  {
    id: 40,
    slug: "captain",
    name: "캡틴",
    aliases: [],
    branch: "모험가",
    role: "해적",
    mainStat: "DEX (민첩)",
    weapon: "건",
  },
  {
    id: 41,
    slug: "cannon-shooter",
    name: "캐논슈터",
    aliases: ["캐슈", "캐논 슈터", "캐논마스터", "캐논 마스터"],
    branch: "모험가",
    role: "해적",
    mainStat: "STR (힘)",
    weapon: "핸드 캐논",
  },
  {
    id: 42,
    slug: "striker",
    name: "스트라이커",
    aliases: ["스커"],
    branch: "시그너스 기사단",
    role: "해적",
    mainStat: "STR (힘)",
    weapon: "너클",
  },
  {
    id: 43,
    slug: "mechanic",
    name: "메카닉",
    aliases: [],
    branch: "레지스탕스",
    role: "해적",
    mainStat: "DEX (민첩)",
    weapon: "건",
  },
  {
    id: 45,
    slug: "eunwol",
    name: "은월",
    aliases: ["쉐이드"],
    branch: "영웅",
    role: "해적",
    mainStat: "STR (힘)",
    weapon: "너클",
  },
  {
    id: 46,
    slug: "angelic-buster",
    name: "엔젤릭버스터",
    aliases: ["엔버", "엔젤릭 버스터"],
    branch: "노바",
    role: "해적",
    mainStat: "DEX (민첩)",
    weapon: "소울슈터 (전용무기)",
  },
  {
    id: 47,
    slug: "ark",
    name: "아크",
    aliases: [],
    branch: "레프",
    role: "해적",
    mainStat: "STR (힘)",
    weapon: "너클",
  },

  // 하이브리드 (1)
  {
    id: 34,
    slug: "xenon",
    name: "제논",
    aliases: [],
    branch: "레지스탕스",
    role: "하이브리드",
    mainStat: "STR (힘), DEX (민첩), LUK (행운)",
    weapon: "에너지 소드 (전용무기)",
  },
];

export const JOB_REGISTRY: readonly JobMeta[] = RAW_JOB_SEEDS.map((seed) => ({
  ...seed,
  officialUrl: getOfficialJobUrl(seed.id),
  avatarUrl: `/images/jobs/${seed.slug}.png`,
  bannerUrl: getOfficialJobBannerUrl(seed.id),
}));

export const JOB_BY_SLUG: ReadonlyMap<string, JobMeta> = new Map(
  JOB_REGISTRY.map((job) => [job.slug, job]),
);

export const JOB_BY_NAME: ReadonlyMap<string, JobMeta> = new Map(
  JOB_REGISTRY.map((job) => [job.name, job]),
);

function normalizeJobKey(raw: string): string {
  return raw
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, "")
    .toLowerCase();
}

const RESOLVE_LOOKUP: ReadonlyMap<string, JobMeta> = (() => {
  const map = new Map<string, JobMeta>();
  for (const job of JOB_REGISTRY) {
    map.set(normalizeJobKey(job.name), job);
    map.set(normalizeJobKey(job.slug), job);
    for (const alias of job.aliases) {
      map.set(normalizeJobKey(alias), job);
    }
  }
  return map;
})();

export function resolveJobByName(
  raw: string | null | undefined,
): JobMeta | null {
  if (!raw) return null;
  const trimmed = raw.replace(/\u00a0/g, " ").trim();
  if (!trimmed) return null;

  const exactName = JOB_BY_NAME.get(trimmed);
  if (exactName) return exactName;

  const exactSlug = JOB_BY_SLUG.get(trimmed.toLowerCase());
  if (exactSlug) return exactSlug;

  return RESOLVE_LOOKUP.get(normalizeJobKey(trimmed)) ?? null;
}

const ALL_JOB_NAMES: readonly string[] = JOB_REGISTRY.map((job) => job.name);

export function getAllJobNames(): readonly string[] {
  return ALL_JOB_NAMES;
}
