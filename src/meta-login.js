// Meta 토큰을 받아 GitHub Secrets에 바로 저장하는 도우미. 토큰은 화면에 출력하지 않는다.
// 반드시 내 터미널에서 직접 실행 (입력을 받아야 하므로):
//   node src/meta-login.js threads     Threads: 로그인 승인 → 코드 → 60일 토큰 → THREADS_ACCESS_TOKEN
//   node src/meta-login.js instagram   Instagram: 대시보드에서 만든 토큰 확인 → INSTAGRAM_ACCESS_TOKEN, INSTAGRAM_USER_ID
// 필요한 것: gh CLI 로그인, 저장소 이름(기본 maehwa-jay/olkiv-autopost, REPO 환경 변수로 변경)
import { createInterface } from "node:readline";
import { execFileSync } from "node:child_process";

const REPO = process.env.REPO || "maehwa-jay/olkiv-autopost";
const THREADS = "https://graph.threads.com";
const IG = "https://graph.instagram.com";

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : s.replace(/[^\r\n]/g, "•"));
    }
    rl.question(question, (a) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(a.trim());
    });
  });
}

async function getJSON(url, init) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error || data.error_message) {
    throw new Error(`${new URL(url).pathname} 실패 (${res.status}): ${data.error?.message || data.error_message || JSON.stringify(data)}`);
  }
  return data;
}

function saveSecret(name, value) {
  execFileSync("gh", ["secret", "set", name, "--repo", REPO], { input: value, stdio: ["pipe", "ignore", "inherit"] });
  console.log(`✅ ${name} 저장 완료 (${REPO})`);
}

function openBrowser(url) {
  try {
    execFileSync(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore" });
  } catch {}
}

async function threads() {
  console.log(`\n[Threads 연결]
Meta 앱 대시보드 → 앱 설정 → 기본 설정에서 "Threads 앱 ID"와 "Threads 앱 시크릿"을 확인하세요.
Threads 사용 사례 설정의 "유효한 OAuth 리디렉션 URI"에 아래 주소를 먼저 등록해야 합니다.\n`);
  const appId = await ask("Threads 앱 ID: ");
  const secret = await ask("Threads 앱 시크릿 (입력이 보이지 않습니다): ", { hidden: true });
  const redirect = (await ask("리디렉션 URI [https://olkivlabs.io/]: ")) || "https://olkivlabs.io/";

  const auth = new URL("https://threads.com/oauth/authorize");
  auth.search = new URLSearchParams({
    client_id: appId, redirect_uri: redirect, scope: "threads_basic,threads_content_publish", response_type: "code",
  });
  console.log(`\n브라우저에서 승인 화면을 엽니다. 열리지 않으면 이 주소를 직접 여세요:\n${auth}\n`);
  openBrowser(auth.href);
  console.log("승인하면 리디렉션 URI로 이동합니다. 페이지가 비어 있거나 오류가 나도 괜찮습니다.");
  const back = await ask("주소창의 전체 주소를 붙여넣으세요 (code=... 포함): ", { hidden: true });
  let code = back;
  try {
    code = new URL(back).searchParams.get("code") || back;
  } catch {}
  code = code.replace(/#_$/, "");

  const short = await getJSON(`${THREADS}/oauth/access_token`, {
    method: "POST",
    body: new URLSearchParams({ client_id: appId, client_secret: secret, code, grant_type: "authorization_code", redirect_uri: redirect }),
  });
  const long = await getJSON(
    `${THREADS}/access_token?${new URLSearchParams({ grant_type: "th_exchange_token", client_secret: secret, access_token: short.access_token })}`,
  );
  const me = await getJSON(`${THREADS}/v1.0/me?${new URLSearchParams({ fields: "id,username", access_token: long.access_token })}`);
  console.log(`\nThreads 계정 @${me.username} 확인. 토큰 유효기간 약 ${Math.round(long.expires_in / 86400)}일`);
  saveSecret("THREADS_ACCESS_TOKEN", long.access_token);
}

async function instagram() {
  console.log(`\n[Instagram 연결]
Meta 앱 대시보드 → Instagram → "Instagram 로그인을 통한 API 설정" → 액세스 토큰 생성에서
내 계정을 추가하고 토큰을 만든 뒤 복사해 두세요.\n`);
  let token = await ask("Instagram 액세스 토큰 (입력이 보이지 않습니다): ", { hidden: true });
  let me;
  try {
    me = await getJSON(`${IG}/me?${new URLSearchParams({ fields: "user_id,username,account_type", access_token: token })}`);
  } catch (e) {
    throw new Error(`토큰 확인 실패: ${e.message}`);
  }
  // 짧은 토큰(1시간)이었다면 60일 토큰으로 바꾼다. 앱 시크릿이 필요하다.
  const tryLong = await ask("이 토큰을 60일 토큰으로 바꿀까요? 대시보드 토큰이 이미 60일짜리면 Enter [y/N]: ");
  if (/^y/i.test(tryLong)) {
    const secret = await ask("Instagram 앱 시크릿 (입력이 보이지 않습니다): ", { hidden: true });
    const long = await getJSON(`${IG}/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: secret, access_token: token })}`);
    token = long.access_token;
    console.log(`60일 토큰으로 바꿨습니다 (약 ${Math.round(long.expires_in / 86400)}일)`);
  }
  console.log(`\nInstagram 계정 @${me.username} (${me.account_type}) 확인, 사용자 ID ${me.user_id}`);
  if (me.account_type && !/BUSINESS|MEDIA_CREATOR|CREATOR/i.test(me.account_type)) {
    console.log("⚠️  프로페셔널(비즈니스/크리에이터) 계정이 아니면 게시할 수 없습니다.");
  }
  saveSecret("INSTAGRAM_ACCESS_TOKEN", token);
  saveSecret("INSTAGRAM_USER_ID", String(me.user_id));
}

const which = process.argv[2];
const run = { threads, instagram }[which];
if (!run) {
  console.log("사용법: node src/meta-login.js threads | instagram");
  process.exit(1);
}
run().catch((e) => {
  console.error(`\n❌ ${e.message}`);
  process.exit(1);
});
