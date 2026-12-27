// Instagram API: 컨테이너 만들기 → 처리 대기 → 게시
// https://developers.facebook.com/documentation/instagram-platform/content-publishing
// 프로페셔널(비즈니스/크리에이터) 계정 필요. 이미지는 공개 URL의 JPEG, 영상은 공개 URL의 MP4.
//
// 두 가지 설정을 지원한다 (INSTAGRAM_API 환경 변수):
// - unified (기본): 통합 로그인. 2026년 이후 새 앱은 이것만 쓸 수 있다.
//   graph.facebook.com + 시스템 사용자 토큰(SUAT), 계정 ID는 /me/assigned_instagram_accounts
// - instagram-login: 예전 Instagram 로그인 앱. graph.instagram.com + 60일 토큰, 계정 ID는 /me
import { graph, waitUntilReady } from "./meta-http.js";

export const IG_MODE = process.env.INSTAGRAM_API === "instagram-login" ? "instagram-login" : "unified";

export function base() {
  const v = process.env.INSTAGRAM_API_VERSION;
  if (IG_MODE === "unified") return `https://graph.facebook.com/${v || "v27.0"}`;
  return v ? `https://graph.instagram.com/${v}` : "https://graph.instagram.com";
}

/** 토큰으로 게시할 Instagram 계정을 찾는다: { id, username } */
export async function resolveAccount(token) {
  const B = base();
  if (IG_MODE === "unified") {
    const { data = [] } = await graph("GET", `${B}/me/assigned_instagram_accounts`, token, { fields: "id,username" });
    if (!data.length) throw new Error("이 토큰에 연결된 Instagram 계정이 없습니다 (assigned_instagram_accounts 비어 있음)");
    return data[0];
  }
  const me = await graph("GET", `${B}/me`, token, { fields: "user_id,username,account_type" });
  return { id: String(me.user_id), username: me.username, account_type: me.account_type };
}

async function container(B, token, userId, params, { video = false } = {}) {
  const { id } = await graph("POST", `${B}/${userId}/media`, token, params);
  await waitUntilReady(
    async () => (await graph("GET", `${B}/${id}`, token, { fields: "status_code" })).status_code,
    video ? { tries: 36, intervalMs: 10000 } : {},
  );
  return id;
}

/** media: { type: "single"|"carousel"|"reel", imageUrls?: string[], videoUrl?: string, coverUrl?: string } */
export async function postToInstagram({ caption, media, token, userId }) {
  const B = base();
  // 계정 ID가 없으면 토큰으로 조회한다
  if (!userId) userId = (await resolveAccount(token)).id;
  let creationId;
  if (media.type === "reel") {
    if (!media.videoUrl) throw new Error("릴스에는 공개 영상 URL이 필요합니다");
    const params = { media_type: "REELS", video_url: media.videoUrl, caption, share_to_feed: "true" };
    if (media.coverUrl) params.cover_url = media.coverUrl;
    creationId = await container(B, token, userId, params, { video: true });
  } else {
    if (!media.imageUrls?.length) throw new Error("Instagram 게시에는 공개 이미지 URL이 필요합니다");
    if (media.type === "carousel" && media.imageUrls.length > 1) {
      const children = [];
      for (const url of media.imageUrls.slice(0, 10)) {
        children.push(await container(B, token, userId, { image_url: url, is_carousel_item: "true" }));
      }
      creationId = await container(B, token, userId, { media_type: "CAROUSEL", children: children.join(","), caption });
    } else {
      creationId = await container(B, token, userId, { image_url: media.imageUrls[0], caption });
    }
  }
  const { id } = await graph("POST", `${B}/${userId}/media_publish`, token, { creation_id: creationId });
  const { permalink } = await graph("GET", `${B}/${id}`, token, { fields: "permalink" }).catch(() => ({}));
  return { id, permalink };
}

export async function refreshInstagramToken(token) {
  const res = await fetch(
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`,
  );
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(`Instagram 토큰 갱신 실패: ${data.error?.message || res.status}`);
  return data;
}
