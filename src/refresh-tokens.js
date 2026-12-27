// 60일짜리 장기 토큰을 갱신해 GitHub Secrets에 다시 저장한다 (매달 1회 실행).
// Actions에서 GH_TOKEN(Secrets 쓰기 권한이 있는 PAT)과 gh CLI가 필요하다.
import { execFileSync } from "node:child_process";
import { refreshThreadsToken } from "./platforms/threads.js";
import { refreshInstagramToken, IG_MODE } from "./platforms/instagram.js";
import { log } from "./common.js";

const jobs = [
  { secret: "THREADS_ACCESS_TOKEN", refresh: refreshThreadsToken },
  // 통합 로그인의 시스템 사용자 토큰은 이 방식으로 갱신하지 않는다 (만료 기간은 대시보드 구성에서 정함)
  ...(IG_MODE === "instagram-login" ? [{ secret: "INSTAGRAM_ACCESS_TOKEN", refresh: refreshInstagramToken }] : []),
];

let failed = false;
for (const { secret, refresh } of jobs) {
  const token = process.env[secret];
  if (!token) {
    log("refresh.skip", { secret });
    continue;
  }
  try {
    const { access_token, expires_in } = await refresh(token);
    if (process.env.GITHUB_ACTIONS) {
      execFileSync("gh", ["secret", "set", secret, "--repo", process.env.GITHUB_REPOSITORY], { input: access_token });
    } else {
      console.log(`${secret} 새 토큰을 받았습니다. 로컬에서는 .env에 직접 넣으세요.`);
    }
    log("refresh.ok", { secret, expires_in_days: Math.round(expires_in / 86400) });
  } catch (e) {
    failed = true;
    log("refresh.error", { secret, message: e.message });
  }
}
if (failed) process.exit(1);
