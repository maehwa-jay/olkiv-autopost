// 게시하지 않고 Meta 연결 상태만 확인한다. 토큰은 출력하지 않는다.
//   GitHub Actions의 meta-check 워크플로에서 실행 (Secrets 사용), 또는 로컬 .env로 실행
import { graph } from "./platforms/meta-http.js";
import { base as igBase, resolveAccount, IG_MODE } from "./platforms/instagram.js";
import { log } from "./common.js";

const THREADS = "https://graph.threads.com/v1.0";
const IG = igBase();

const lines = [];
let failed = false;

async function check(label, envNames, fn) {
  const missing = envNames.filter((n) => !process.env[n]);
  if (missing.length) {
    lines.push(`- ⏭️ **${label}**: 설정 안 됨 (${missing.join(", ")})`);
    return;
  }
  try {
    lines.push(`- ✅ **${label}**: ${await fn()}`);
  } catch (e) {
    failed = true;
    lines.push(`- ❌ **${label}**: ${e.message}`);
  }
}

await check("Threads", ["THREADS_ACCESS_TOKEN"], async () => {
  const t = process.env.THREADS_ACCESS_TOKEN;
  const me = await graph("GET", `${THREADS}/me`, t, { fields: "id,username" });
  let quota = "";
  try {
    const q = await graph("GET", `${THREADS}/${me.id}/threads_publishing_limit`, t, { fields: "quota_usage,config" });
    const d = q.data?.[0];
    if (d) quota = ` · 오늘 게시 ${d.quota_usage}/${d.config?.quota_total ?? "?"}`;
  } catch {}
  return `@${me.username}${quota}`;
});

await check("Instagram", ["INSTAGRAM_ACCESS_TOKEN"], async () => {
  const t = process.env.INSTAGRAM_ACCESS_TOKEN;
  const me = await resolveAccount(t);
  const id = process.env.INSTAGRAM_USER_ID || me.id;
  let note = ` · ${IG_MODE === "unified" ? "통합 로그인" : "Instagram 로그인"}`;
  if (process.env.INSTAGRAM_USER_ID && String(me.id) !== process.env.INSTAGRAM_USER_ID) {
    note += ` · ⚠️ INSTAGRAM_USER_ID가 토큰의 계정(${me.id})과 다릅니다`;
  }
  let quota = "";
  try {
    const q = await graph("GET", `${IG}/${id}/content_publishing_limit`, t, { fields: "quota_usage,config" });
    const d = q.data?.[0];
    if (d) quota = ` · 오늘 게시 ${d.quota_usage}/${d.config?.quota_total ?? "?"}`;
  } catch {}
  return `@${me.username}${me.account_type ? ` (${me.account_type})` : ""}${quota}${note}`;
});

const summary = `### Meta 연결 확인\n${lines.join("\n")}`;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFile } = await import("node:fs/promises");
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
}
log("meta.check", { failed });
if (failed) process.exit(1);
