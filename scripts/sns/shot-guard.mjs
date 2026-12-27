// 撮影中に止める通信。撮影が DB に残ると、訪問・登録の集計に混ざるため、
// アプリの API（/api/）と、読み取り以外の通信（POST など）はすべて止める。
export function isBlockedRequest(method, url) {
  return !["GET", "HEAD"].includes(method.toUpperCase()) || /^\/+api(\/|$)/i.test(new URL(url).pathname);
}

/** ページを開く前に呼ぶ。止めた通信の一覧を返す */
export async function blockWrites(context) {
  const blocked = [];
  await context.route("**/*", (route) => {
    const r = route.request();
    if (!isBlockedRequest(r.method(), r.url())) return route.continue();
    blocked.push(`${r.method()} ${new URL(r.url()).pathname}`);
    return route.abort();
  });
  return blocked;
}
