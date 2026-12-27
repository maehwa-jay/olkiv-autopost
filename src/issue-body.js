// 승인용 GitHub Issue 본문을 만들고, 승인 시 (수정된) 본문에서 글을 다시 읽는다.
// 이슈 본문의 표시(<!-- ... -->) 사이 글이 최종 게시 문구가 된다. 이슈를 편집하면 수정본이 올라간다.

export function buildIssueBody({ date, topic, post, imageUrl }) {
  const caption = `${post.instagram_caption}\n\n${post.hashtags.join(" ")}`;
  return `## ${date} Olkiv Labs 게시물 초안

**주제**: ${topic.pillar} · \`${topic.id}\`

<img src="${imageUrl}" width="360" alt="카드 미리보기">

### Threads
<!-- THREADS_START -->
${post.threads_text}
<!-- THREADS_END -->

### Instagram 캡션
<!-- IG_START -->
${caption}
<!-- IG_END -->

---
- ✅ **승인하고 바로 올리기**: \`approved\` 라벨을 붙이거나 \`/approve\` 댓글
- ✏️ **글 고치기**: 이 이슈 본문을 편집한 뒤 승인 (표시 줄 \`<!-- -->\`은 지우지 마세요)
- ❌ **오늘은 건너뛰기**: 이슈 닫기

<!-- DRAFT_DATE:${date} -->
`;
}

function between(body, start, end) {
  const m = body.match(new RegExp(`<!-- ${start} -->\\r?\\n([\\s\\S]*?)\\r?\\n<!-- ${end} -->`));
  return m ? m[1].trim() : null;
}

export function parseIssueBody(body) {
  const date = body.match(/<!-- DRAFT_DATE:(\d{4}-\d{2}-\d{2}) -->/)?.[1];
  const threads = between(body, "THREADS_START", "THREADS_END");
  const caption = between(body, "IG_START", "IG_END");
  if (!date || threads == null || caption == null) {
    throw new Error("이슈 본문에서 날짜/Threads/Instagram 구역을 찾지 못했습니다. <!-- --> 표시 줄이 지워졌는지 확인하세요.");
  }
  if ([...threads].length > 500) throw new Error(`Threads 글이 500자를 넘습니다 (${[...threads].length}자)`);
  if ([...caption].length > 2200) throw new Error(`Instagram 캡션이 2200자를 넘습니다 (${[...caption].length}자)`);
  const tags = caption.match(/#[^\s#]+/g) || [];
  if (tags.length > 30) throw new Error(`해시태그가 30개를 넘습니다 (${tags.length}개)`);
  return { date, threads, caption };
}
