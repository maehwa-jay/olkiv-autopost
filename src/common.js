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
