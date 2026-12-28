import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DRAFTS_DIR = path.join(ROOT, "drafts");
export const HISTORY_FILE = path.join(ROOT, "history.json");

// .env가 있으면 읽는다 (로컬 테스트용, 의존성 없이)
const envFile = path.join(ROOT, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && m[2] && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

/** 한국 시간 기준 오늘 날짜 (YYYY-MM-DD) */
export function todayKST() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export async function readJSON(file, fallback) {
  if (!existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, "utf8"));
}

export async function writeJSON(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2) + "\n");
}

/** history.json: { posts: { "YYYY-MM-DD": { topicId, headline, threads?, instagram? } } } */
export async function loadHistory() {
  return readJSON(HISTORY_FILE, { posts: {} });
}

export function draftDir(date) {
  return path.join(DRAFTS_DIR, date);
}

/**
 * drafts/<date>/<file> 의 공개 URL. Meta 서버가 이 주소에서 이미지·영상을 내려받는다 (저장소가 공개여야 함).
 * - 이미지: raw.githubusercontent.com
 * - 영상: raw는 MP4를 application/octet-stream으로 주므로, video/mp4로 주는 jsDelivr를 쓴다.
 *   ref에 커밋 SHA를 넣으면 캐시 문제 없이 그 시점 파일을 가리킨다.
 */
export function publicUrl(date, file, { ref } = {}) {
  const rel = `drafts/${date}/${file}`;
  if (process.env.PUBLIC_BASE_URL) return `${process.env.PUBLIC_BASE_URL.replace(/\/$/, "")}/${rel}`;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) return null;
  const r = ref || process.env.GITHUB_SHA || process.env.GITHUB_REF_NAME || "main";
  if (file.endsWith(".mp4")) return `https://cdn.jsdelivr.net/gh/${repo}@${r}/${rel}`;
  return `https://raw.githubusercontent.com/${repo}/${ref || process.env.GITHUB_REF_NAME || "main"}/${rel}`;
}

/** 한국 시간 요일 (0=일 ... 6=토) */
export function weekdayKST(date) {
  return new Date(`${date}T12:00:00+09:00`).getUTCDay();
}

export function log(event, data = {}) {
  // 한 줄 JSON 로그: Actions 로그에서 검색하기 쉽게
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));
}

const WEEKDAY = "일월화수목금토";

export async function loadSchedule() {
  return readJSON(path.join(ROOT, "brand/schedule.json"), { slots: [], reel_plan: [] });
}

/** 그 날짜에 릴스가 들어갈 칸 (reel_plan에서 from이 date 이하인 마지막 항목) */
export function reelSlotFor(schedule, date) {
  const plan = (schedule.reel_plan || []).filter((p) => p.from <= date).sort((a, b) => a.from.localeCompare(b.from));
  return plan.at(-1)?.slot ?? null;
}

/**
 * 그 날짜의 게시 칸 목록. 초안 id는 "YYYY-MM-DD_HHMM" (시간 순으로 정렬되도록).
 * publishAt은 한국 시간 기준 ISO 문자열.
 */
export function slotsFor(schedule, date) {
  const reel = reelSlotFor(schedule, date);
  const roles = schedule.roles;
  const motionDay = Boolean(reel && roles?.brand_reel && weekdayKST(date) === roles.brand_reel.weekday);
  // 홍보 칸: 모션 릴스 날은 릴스 칸, 아니면 brand_slot_order에서 릴스 칸이 아닌 첫 칸. roles가 없으면 모든 칸이 홍보
  const brandKey = motionDay ? reel : (roles?.brand_slot_order || []).find((k) => k !== reel && schedule.slots.some((s) => s.key === k));
  return schedule.slots.map((s) => ({
    ...s,
    id: `${date}_${s.time.replace(":", "")}`,
    date,
    reel: s.key === reel,
    role: !roles || s.key === brandKey ? "brand" : "ai",
    style: s.key === reel ? (motionDay ? "motion" : "reel") : "card",
    publishAt: `${date}T${s.time}:00+09:00`,
    weekday: WEEKDAY[weekdayKST(date)],
  }));
}

export const ROLE_LABEL = { brand: "Olkiv 홍보", ai: "AI 주목" };

/** 초안 id → 사람이 읽는 이름: "12/28(월) 오후 12:30" */
export function slotTitle(slot) {
  const [, m, d] = slot.date.split("-");
  return `${Number(m)}/${Number(d)}(${slot.weekday}) ${slot.label} ${slot.time}`;
}

/** 최근 초안들 (게시 여부와 관계없이, 새것부터). 주제·각도·제목이 겹치지 않게 하는 데 쓴다. */
export async function recentDrafts(limit = 30) {
  const { readdir } = await import("node:fs/promises");
  if (!existsSync(DRAFTS_DIR)) return [];
  const ids = (await readdir(DRAFTS_DIR)).filter((n) => /^\d{4}-\d{2}-\d{2}/.test(n)).sort().reverse();
  const out = [];
  for (const id of ids) {
    const p = await readJSON(path.join(DRAFTS_DIR, id, "post.json"), null);
    if (!p) continue;
    out.push({
      id,
      topicId: p.topic?.id,
      pillar: p.topic?.pillarKey || p.topic?.pillar,
      angle: p.topic?.angle,
      headline: p.post?.slides?.[0]?.title || p.post?.card_headline,
      ...(p.topic?.kind === "ai" ? { aiTitle: p.topic.title, sources: (p.topic.sources || []).map((s) => s.url) } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}
