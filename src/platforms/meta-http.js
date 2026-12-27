// Threads·Instagram Graph API 공통 호출. 오류 메시지에는 경로만 남겨 토큰이 로그에 찍히지 않게 한다.
export async function graph(method, url, token, params = {}) {
  const u = new URL(url);
  params = { ...params, access_token: token };
  let body;
  if (method === "GET") {
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  } else {
    body = new URLSearchParams(params);
  }
  const res = await fetch(u, { method, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const err = data.error || {};
    throw new Error(`${method} ${u.pathname} 실패 (${res.status}): ${err.message || JSON.stringify(data)}${err.code ? ` [code ${err.code}]` : ""}`);
  }
  return data;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 컨테이너(업로드한 미디어)가 처리될 때까지 기다린다 */
export async function waitUntilReady(check, { tries = 20, intervalMs = 5000 } = {}) {
  for (let i = 0; i < tries; i++) {
    const status = await check();
    if (status === "FINISHED") return;
    if (status === "ERROR" || status === "EXPIRED") throw new Error(`미디어 처리 실패: ${status}`);
    await sleep(intervalMs);
  }
  throw new Error("미디어 처리 대기 시간 초과");
}
