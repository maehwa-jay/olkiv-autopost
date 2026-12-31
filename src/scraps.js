// Slack 스크랩 채널: 운영자가 올린 글(링크·메모·붙여넣은 본문)을 AI 주목 칸 후보로 읽고, 처리 결과를 반응으로 남긴다.
// SLACK_BOT_TOKEN, SLACK_SCRAP_CHANNEL_ID가 없으면 아무것도 하지 않는다.
// 처리 상태는 봇이 단 반응으로 구분한다: ✅ 초안으로 씀 · 💤 쓰지 않기로 함 · 👀 검토했고 다음 후보로 남김
// 붙여넣은 본문은 Claude에게만 넘기고 저장·로그하지 않는다 (저장소와 Actions 로그가 공개).
//   node src/scraps.js     지금 후보 목록 확인 (본문은 길이만 표시)
import { pathToFileURL } from "node:url";
import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { ROOT, log } from "./common.js";

export const REACTION = { used: "white_check_mark", skip: "zzz", later: "eyes" };
const POOL_DAYS = 21; // 이 기간 안에 올라온 것만 후보로 본다
const MAX_SCRAPS = 10; // 한 번에 검토할 최대 개수 (최근 것부터)
const TEXT_LIMIT = 8000;
const MAX_IMAGES = 4; // 스크랩 하나당 읽을 이미지 수
const IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_DIR = ".scrap-tmp"; // 실행 중에만 쓰고 지운다 (.gitignore)

export function scrapsEnabled() {
  return Boolean(process.env.SLACK_BOT_TOKEN && process.env.SLACK_SCRAP_CHANNEL_ID);
}

async function api(method, params, { get = false } = {}) {
  const headers = { authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}` };
  const res = get
    ? await fetch(`https://slack.com/api/${method}?${new URLSearchParams(params)}`, { headers })
    : await fetch(`https://slack.com/api/${method}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify(params),
      });
  const data = await res.json();
  if (!data.ok) throw new Error(`Slack ${method} 실패: ${data.error}`);
  return data;
}

/** Slack mrkdwn의 <url|글자> 링크를 풀어 URL 목록과 일반 글로 나눈다 */
export function parseSlackText(text = "") {
  const urls = [];
  const plain = text
    .replace(/<(https?:\/\/[^>|]+)(?:\|([^>]*))?>/g, (_, url, label) => {
      urls.push(url);
      return label && label !== url ? label : "";
    })
    .replace(/<[@#!][^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
  return { urls: [...new Set(urls)], plain };
}

/** 게시물에 공개로 적을 주소: Medium 친구 링크 키(sk)와 추적 파라미터를 뗀다 */
export function publicSourceUrl(url) {
  try {
    const u = new URL(url);
    for (const k of ["sk", "source", "utm_source", "utm_medium", "utm_campaign"]) u.searchParams.delete(k);
    return u.toString().replace(/\?$/, "");
  } catch {
    return url;
  }
}

/**
 * 아직 처리하지 않은 스크랩 (최근 것부터 최대 MAX_SCRAPS개)
 * @returns [{ ts, posted, urls, note, text, unfurl, images, reviewed }]  text는 붙여넣은 본문, images는 첨부 이미지(아직 내려받기 전)
 */
export async function loadScraps() {
  if (!scrapsEnabled()) return [];
  const me = await api("auth.test", {});
  const oldest = String(Math.floor(Date.now() / 1000) - POOL_DAYS * 86400);
  const hist = await api("conversations.history", { channel: process.env.SLACK_SCRAP_CHANNEL_ID, oldest, limit: "200" }, { get: true });
  const mine = (m, name) => (m.reactions || []).some((r) => r.name === name && r.users?.includes(me.user_id));
  const out = [];
  for (const m of hist.messages || []) {
    if (m.bot_id || m.user === me.user_id || (m.subtype && m.subtype !== "file_share" && m.subtype !== "thread_broadcast")) continue;
    if (mine(m, REACTION.used) || mine(m, REACTION.skip)) continue;
    const { urls, plain } = parseSlackText(m.text);
    const unfurl = (m.attachments || [])
      .filter((a) => a.title || a.text)
      .map((a) => [a.service_name, a.title, a.text].filter(Boolean).join(" · "))
      .join("\n");
    const images = (m.files || [])
      .filter((f) => /^image\/(png|jpe?g|webp|gif)$/.test(f.mimetype || "") && f.url_private_download && (f.size || 0) <= IMAGE_BYTES)
      .slice(0, MAX_IMAGES)
      .map((f) => ({ url: f.url_private_download, ext: (f.filetype || f.mimetype.split("/")[1] || "png").replace("jpeg", "jpg") }));
    if (!urls.length && !images.length && plain.length < 200) continue; // 링크·이미지·본문 없는 짧은 대화는 건너뜀
    out.push({
      ts: m.ts,
      posted: new Date(Number(m.ts) * 1000).toISOString().slice(0, 10),
      urls,
      note: plain.length <= 300 ? plain : "",
      text: plain.length > 300 ? plain.slice(0, TEXT_LIMIT) : "",
      unfurl: unfurl.slice(0, 600),
      images,
      reviewed: mine(m, REACTION.later),
    });
    if (out.length >= MAX_SCRAPS) break;
  }
  log("scraps.loaded", { count: out.length, reviewed: out.filter((s) => s.reviewed).length });
  return out;
}

/**
 * 첨부 이미지(글 캡처 등)를 IMAGE_DIR에 내려받아 각 스크랩에 imagePaths(저장소 기준 상대 경로)를 채운다.
 * Slack 앱에 files:read 권한이 없으면 imageError만 남기고 넘어간다.
 */
export async function downloadScrapImages(scraps) {
  const dir = path.join(ROOT, IMAGE_DIR);
  let count = 0;
  for (const x of scraps) {
    x.imagePaths = [];
    for (const [i, img] of (x.images || []).entries()) {
      try {
        const res = await fetch(img.url, { headers: { authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}` } });
        const type = res.headers.get("content-type") || "";
        if (!res.ok || !type.startsWith("image/")) throw new Error(`이미지를 받지 못함 (${res.status} ${type.split(";")[0]})`);
        await mkdir(dir, { recursive: true });
        const rel = `${IMAGE_DIR}/${x.ts.replace(".", "-")}-${i + 1}.${img.ext}`;
        await writeFile(path.join(ROOT, rel), Buffer.from(await res.arrayBuffer()));
        x.imagePaths.push(rel);
        count++;
      } catch (e) {
        x.imageError = "이미지를 열지 못했습니다 (Slack 앱 files:read 권한 확인)";
        log("scraps.error", { ts: x.ts, error: e.message });
      }
    }
  }
  if (count) log("scraps.images", { count });
  return count;
}

export async function cleanupScrapImages() {
  await rm(path.join(ROOT, IMAGE_DIR), { recursive: true, force: true });
}

/** 처리 결과 표시: 반응을 달고, 필요하면 스레드에 한 줄 남긴다. 실패해도 예외를 던지지 않는다 */
export async function markScrap(ts, kind, message) {
  if (!scrapsEnabled() || !ts) return;
  const channel = process.env.SLACK_SCRAP_CHANNEL_ID;
  try {
    await api("reactions.add", { channel, timestamp: ts, name: REACTION[kind] });
  } catch (e) {
    if (!/already_reacted/.test(e.message)) log("scraps.error", { ts, kind, error: e.message });
  }
  if (kind !== "later") {
    try {
      await api("reactions.remove", { channel, timestamp: ts, name: REACTION.later });
    } catch {}
  }
  if (message) {
    try {
      await api("chat.postMessage", { channel, thread_ts: ts, text: message, unfurl_links: false });
    } catch (e) {
      log("scraps.error", { ts, kind, error: e.message });
    }
  }
  log("scraps.mark", { ts, kind });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const list = await loadScraps();
  console.log(JSON.stringify(list.map((s) => ({ ...s, text: s.text ? `(본문 ${s.text.length}자)` : "", images: s.images.length })), null, 2));
}
