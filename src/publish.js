// 승인된 이슈 본문을 읽어 Threads·Instagram에 올리고 history.json에 기록한다.
//   ISSUE_BODY="..." node src/publish.js            (Actions에서 사용)
//   node src/publish.js --issue-file drafts/2026-12-27/issue.md --dry-run   (로컬 확인)
// 한 플랫폼만 성공했다면 다시 실행할 때 성공한 쪽은 건너뛴다 (중복 게시 방지).
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { ROOT, HISTORY_FILE, loadHistory, writeJSON, draftDir, publicUrl, readJSON, log } from "./common.js";
import { parseIssueBody } from "./issue-body.js";
import { postToThreads } from "./platforms/threads.js";
import { postToInstagram } from "./platforms/instagram.js";

const DRY = process.argv.includes("--dry-run");
const fileArg = process.argv[process.argv.indexOf("--issue-file") + 1];

async function main() {
  const body = process.env.ISSUE_BODY ?? (process.argv.includes("--issue-file") ? await readFile(path.resolve(fileArg), "utf8") : null);
  if (!body) throw new Error("ISSUE_BODY 환경 변수나 --issue-file 이 필요합니다");
  const { date, threads, caption } = parseIssueBody(body);

  const draft = await readJSON(path.join(draftDir(date), "post.json"), null);
  // 형식 다양화 전에 만든 초안(card.jpg 1장)도 올릴 수 있게 한다
  if (draft && !draft.media && existsSync(path.join(draftDir(date), "card.jpg"))) {
    draft.media = { type: "single", images: ["card.jpg"] };
    draft.post = { ...draft.post, slides: [{ title: draft.post?.card_headline }] };
  }
  if (!draft?.media) throw new Error(`drafts/${date}/post.json 이 없거나 형식이 맞지 않습니다`);
  const files = draft.media.type === "reel" ? [draft.media.video, draft.media.cover] : draft.media.images;
  for (const f of files) if (!existsSync(path.join(draftDir(date), f))) throw new Error(`drafts/${date}/${f} 가 없습니다`);
  const url = (f) => publicUrl(date, f);
  const media =
    draft.media.type === "reel"
      ? { type: "reel", videoUrl: url(draft.media.video), coverUrl: url(draft.media.cover) }
      : { type: draft.media.type, imageUrls: draft.media.images.map(url) };

  const history = await loadHistory();
  const entry = (history.posts[date] ||= { topicId: draft.topic?.id, format: draft.media.type, headline: draft.post?.slides?.[0]?.title });
  const results = [];

  const targets = [
    {
      key: "threads",
      label: "Threads",
      enabled: !!process.env.THREADS_ACCESS_TOKEN,
      run: () => postToThreads({ text: threads, media, token: process.env.THREADS_ACCESS_TOKEN }),
    },
    {
      key: "instagram",
      label: "Instagram",
      enabled: !!(process.env.INSTAGRAM_ACCESS_TOKEN && process.env.INSTAGRAM_USER_ID),
      run: () =>
        postToInstagram({ caption, media, token: process.env.INSTAGRAM_ACCESS_TOKEN, userId: process.env.INSTAGRAM_USER_ID }),
    },
  ];

  for (const t of targets) {
    if (entry[t.key]) {
      results.push({ ...t, status: "already", ...entry[t.key] });
      continue;
    }
    if (DRY) {
      results.push({ ...t, status: "dry" });
      continue;
    }
    if (!t.enabled) {
      results.push({ ...t, status: "skipped", error: "토큰이 설정되지 않음" });
      continue;
    }
    try {
      const r = await t.run();
      entry[t.key] = { id: r.id, permalink: r.permalink, at: new Date().toISOString() };
      results.push({ ...t, status: "ok", ...r });
      log("publish.ok", { date, platform: t.key, id: r.id });
      await writeJSON(HISTORY_FILE, history); // 하나 성공할 때마다 바로 기록
    } catch (e) {
      results.push({ ...t, status: "error", error: e.message });
      log("publish.error", { date, platform: t.key, message: e.message });
    }
  }

  const icon = { ok: "✅", already: "☑️", dry: "🧪", skipped: "⏭️", error: "❌" };
  const lines = results.map((r) => {
    const tail = r.permalink ? ` ${r.permalink}` : r.error ? ` — ${r.error}` : "";
    const word = { ok: "게시 완료", already: "이미 게시됨", dry: "드라이런", skipped: "건너뜀", error: "실패" }[r.status];
    return `- ${icon[r.status]} **${r.label}**: ${word}${tail}`;
  });
  // 오류가 있거나, 한 곳도 올라가지 않았으면(토큰 미설정 등) 실패로 본다. 이슈를 닫지 않기 위해서다.
  const posted = results.some((r) => r.status === "ok" || r.status === "already");
  const failed = results.some((r) => r.status === "error") || (!DRY && !posted);
  const hint = !posted && !results.some((r) => r.status === "error")
    ? "\n아직 아무 곳에도 올라가지 않았습니다. Threads·Instagram 토큰을 Secrets에 등록한 뒤 `/approve` 댓글을 다시 다세요."
    : failed ? "\n실패한 플랫폼만 다시 올리려면 `/approve` 댓글을 다시 다세요." : "";
  const summary = `### ${date} 게시 결과\n${lines.join("\n")}\n${hint}`;

  console.log(summary);
  await writeFile(path.join(ROOT, ".publish-result.md"), summary);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `failed=${failed}\n`);
  if (DRY) console.log(`\n--- Threads ---\n${threads}\n\n--- Instagram ---\n${caption}\n\n미디어(${media.type}): ${JSON.stringify(media)}`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  log("publish.fatal", { message: e.message });
  process.exit(1);
});
