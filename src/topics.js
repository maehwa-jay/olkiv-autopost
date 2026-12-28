// 칸(오전·오후·저녁, 릴스)마다 주제와 각도를 고른다.
// 1) Slack /topic 으로 들어온 요청 주제가 있으면 먼저 쓴다 (릴스가 아닌 칸부터).
// 2) 나머지 칸은 그 칸에 어울리는 pillar 중 가장 오래 안 쓴 것 → 그 안에서 가장 오래 안 쓴 주제 → 가장 오래 안 쓴 각도.
//    같은 날 안에서는 pillar가 겹치지 않게 한다.
import path from "node:path";
import { ROOT, readJSON } from "./common.js";

/** recent(새것부터)에서 조건에 맞는 첫 위치. 없으면 Infinity (= 가장 오래전) */
function age(recent, pred) {
  const i = recent.findIndex(pred);
  return i === -1 ? Infinity : i;
}

/** 가장 오래 안 쓴 것을 고른다. 동점이면 seed로 돌려서 매번 같은 순서가 되지 않게 한다 */
function oldest(items, ageOf, seed) {
  const scored = items.map((it, i) => ({ it, a: ageOf(it), tie: (i + seed) % items.length }));
  scored.sort((x, y) => (y.a === x.a ? x.tie - y.tie : y.a - x.a));
  return scored[0]?.it;
}

export async function loadTopics() {
  const t = await readJSON(path.join(ROOT, "brand/topics.json"), null);
  if (!t?.topics?.length) throw new Error("brand/topics.json에 주제가 없습니다");
  return t;
}

/**
 * @param slots   slotsFor() 결과 중 새로 만들 칸들
 * @param recent  recentDrafts() 결과 (새것부터)
 * @param queue   요청 주제 [{ number, text }] (오래된 것부터)
 * @returns Map<slotId, topic>  topic = { id, pillar(라벨), pillarKey, brief, angle, angleIndex, queueIssue? }
 */
export function pickTopics({ slots, recent, queue = [], catalog, seed = 0 }) {
  const picks = new Map();
  const used = [...recent]; // 이번 묶음에서 고른 것도 앞에 쌓아 겹치지 않게
  const q = [...queue];

  // 요청 주제: 릴스가 아닌 칸 먼저, 그다음 릴스 칸
  const order = [...slots].sort((a, b) => Number(a.reel) - Number(b.reel));
  for (const s of order) {
    if (!q.length) break;
    const req = q.shift();
    const topic = {
      id: `request-${req.number}`,
      pillar: "요청 주제",
      pillarKey: "request",
      brief: req.text,
      angle: "",
      queueIssue: req.number,
    };
    picks.set(s.id, topic);
    used.unshift({ topicId: topic.id, pillar: "request" });
  }

  const todayPillars = new Set();
  for (const s of slots) {
    if (picks.has(s.id)) continue;
    const slotType = s.reel ? "reel" : s.key;
    const brandPillars = Object.entries(catalog.pillars).filter(([, p]) => p.role !== "ai");
    let pillars = brandPillars.filter(([, p]) => p.slots.includes(slotType)).map(([k]) => k);
    if (!pillars.length) pillars = brandPillars.map(([k]) => k);
    const fresh = pillars.filter((k) => !todayPillars.has(k));
    const pillarKey = oldest(fresh.length ? fresh : pillars, (k) => age(used, (r) => r.pillar === k || r.pillar === catalog.pillars[k].label), seed);
    const inPillar = catalog.topics.filter((t) => t.pillar === pillarKey);
    const t = oldest(inPillar, (x) => age(used, (r) => r.topicId === x.id), seed);
    const angles = t.angles?.length ? t.angles : [""];
    const angle = oldest(angles, (a) => age(used, (r) => r.topicId === t.id && r.angle === a), seed);
    const topic = {
      id: t.id,
      pillar: catalog.pillars[pillarKey].label,
      pillarKey,
      brief: t.brief,
      angle,
      angleIndex: angles.indexOf(angle),
    };
    picks.set(s.id, topic);
    todayPillars.add(pillarKey);
    used.unshift({ topicId: t.id, pillar: pillarKey, angle });
  }
  return picks;
}

/**
 * AI 칸의 기본 설명 주제 (웹 검색이 실패했거나 쓸 만한 소식이 모자랄 때).
 * role이 ai인 pillar에서 가장 오래 안 쓴 주제·각도를 n개 고른다.
 */
export function pickAiFallback({ catalog, recent, n, seed = 0 }) {
  const keys = Object.entries(catalog.pillars).filter(([, p]) => p.role === "ai").map(([k]) => k);
  const pool = catalog.topics.filter((t) => keys.includes(t.pillar));
  const used = [...recent];
  const out = [];
  for (let i = 0; i < n && pool.length; i++) {
    const t = oldest(pool.filter((x) => !out.some((o) => o.id === x.id)), (x) => age(used, (r) => r.topicId === x.id), seed);
    if (!t) break;
    const angles = t.angles?.length ? t.angles : [""];
    const angle = oldest(angles, (a) => age(used, (r) => r.topicId === t.id && r.angle === a), seed);
    out.push({ id: t.id, kind: "ai", fallback: true, pillar: catalog.pillars[t.pillar].label, pillarKey: t.pillar, title: t.brief, brief: t.brief, angle, sources: [] });
    used.unshift({ topicId: t.id, pillar: t.pillar, angle });
  }
  return out;
}
