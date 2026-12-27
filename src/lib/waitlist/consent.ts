// 同意文面とプライバシーポリシーの版（クライアント・サーバー共通の唯一の定義）。
// 文面を変えたら版を上げる。登録時にこの版を保存する（waitlist.signups.consent_version）。
// "-draft" が付いている間は法務確認前（docs/legal/GATE0_LEGAL_CHECKLIST.md）。公開前に所有者が確定する。
// 2026-11-24: プライバシーポリシーに保存期間を記載（D-013）。法務確認（委託先の所在国など）が済むまで "-draft" のまま
// 2026-12-02: 利用状況の記録に「スクロール・登録ボタンの押下・入力の開始」を明記（Issue #59、D-017）
// 2026-12-03: 開始演出の「表示済み」の印をブラウザに保存することを 5 章に明記（Issue #66、D-018）
// 2026-12-27: LINE の友だち追加を LP に出す場合（友だち追加 URL を設定した場合）だけ表示する章（5-2）と利用状況の記載を追加（Issue #273）
export const CONSENT_VERSION = "2026-12-27-draft";

export const CONSENT_TEXT_REQUIRED =
  "プライバシーポリシーに同意し、おふろクエストのリリース情報（公開のお知らせ等）をメールで受け取ります（必須）";

export const CONSENT_TEXT_MARKETING = "リリース情報以外のお知らせ（キャンペーン等）も受け取る（任意）";

export const PRIVACY_POLICY_VERSION = CONSENT_VERSION;
