// 新LP（/yado）の設定。
// 「湯宿を試す」「おためしバトル」の試遊は、リポジトリにまだ存在しない（置き場所も未決）。
// URL が決まったらここに入れる。null のあいだは、入口のボタンを表示しない（リンク切れ・仮のURLを出さない）。
export const TRIAL_LINKS: { yado: string | null; battle: string | null } = {
  yado: null,
  battle: null,
};
