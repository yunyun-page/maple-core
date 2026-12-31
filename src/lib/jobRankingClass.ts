/**
 * Nexon Open API `/ranking/overall`의 `class` 필터 값 매핑.
 * 공식 OpenAPI 스펙(랭킹 정보 조회)의 enum을 기준으로 하며, 직업 개편 등으로
 * 표기가 바뀐 경우를 대비해 대체 표기를 앞선 값 뒤에 둔다.
 */
const RANKING_CLASSES_BY_SLUG: Readonly<Record<string, readonly string[]>> = {
  hero: ["전사-히어로"],
  paladin: ["전사-팔라딘"],
  "dark-knight": ["전사-다크나이트"],
  "soul-master": ["기사단-소울마스터"],
  mihile: ["기사단-미하일"],
  blaster: ["레지스탕스-블래스터"],
  "demon-slayer": ["레지스탕스-데몬슬레이어"],
  "demon-avenger": ["레지스탕스-데몬어벤져"],
  aran: ["아란-전체 전직"],
  kaiser: ["카이저-전체 전직"],
  adele: ["아델-전체 전직"],
  zero: ["초월자-제로"],
  ren: ["렌-전체 전직"],
  "arch-mage-fp": ["마법사-아크메이지(불,독)"],
  "arch-mage-il": ["마법사-아크메이지(썬,콜)"],
  bishop: ["마법사-비숍"],
  "flame-wizard": ["기사단-플레임위자드"],
  "battle-mage": ["레지스탕스-배틀메이지"],
  evan: ["에반-전체 전직"],
  luminous: ["루미너스-전체 전직"],
  illium: ["일리움-전체 전직"],
  lara: ["라라-전체 전직"],
  kinesis: ["프렌즈 월드-키네시스"],
  lethe: ["레테-전체 전직"],
  bowmaster: ["궁수-보우마스터"],
  marksman: ["궁수-신궁"],
  pathfinder: ["궁수-패스파인더"],
  "wind-breaker": ["기사단-윈드브레이커"],
  "wild-hunter": ["레지스탕스-와일드헌터"],
  mercedes: ["메르세데스-전체 전직"],
  kain: ["카인-전체 전직"],
  "night-lord": ["도적-나이트로드"],
  shadower: ["도적-섀도어"],
  "dual-blade": ["도적-듀얼블레이더"],
  "night-walker": ["기사단-나이트워커"],
  phantom: ["팬텀-전체 전직"],
  cadena: ["카데나-전체 전직"],
  khali: ["칼리-전체 전직"],
  hoyoung: ["호영-전체 전직"],
  viper: ["해적-바이퍼"],
  captain: ["해적-캡틴"],
  "cannon-shooter": ["해적-캐논마스터", "해적-캐논슈터"],
  striker: ["기사단-스트라이커"],
  mechanic: ["레지스탕스-메카닉"],
  eunwol: ["은월-전체 전직"],
  "angelic-buster": ["엔젤릭버스터-전체 전직"],
  ark: ["아크-전체 전직"],
  xenon: ["레지스탕스-제논"],
};

export function getJobRankingClasses(slug: string): readonly string[] {
  return RANKING_CLASSES_BY_SLUG[slug] ?? [];
}
