// 開発用の試作ページ（/lab 以下。Issue #38）を開けるかどうか。
// 本番（Vercel の production）では必ず閉じる。Vercel 以外では、開発サーバーか、明示的な指定（OHURO_LAB=1）のときだけ開く。
type Env = Readonly<Record<string, string | undefined>>;

export function isLabEnabled(env: Env = process.env): boolean {
  if (env.VERCEL_ENV) return env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development";
  return env.NODE_ENV === "development" || env.OHURO_LAB === "1";
}

/** /lab 以下のパスか（ページと、判定に使うファイルの両方） */
export function isLabPath(pathname: string): boolean {
  return pathname === "/lab" || pathname.startsWith("/lab/");
}
