// X のフォローの文言（仮。相談役の承認が必要。Issue #278）。
// 効果・特典を断定しない（「確実」「必ず」などは使わない）。X のフォローは事前登録ではないことを明示する。
export const X_FOLLOW_COPY = {
  /** ボタンの上の見出し（仮） */
  lead: "X（旧 Twitter）でも、開発の情報をお知らせします（仮）",
  /** ボタン */
  button: "X でフォローする",
  /** 注記（仮）。LINE の友だち追加を出しているとき。X のフォローは事前登録とは別で、お知らせはメールまたは LINE の登録者に送ること */
  noteWithLine:
    "X のフォローは、事前登録（メール・LINE）とは別です。公開のお知らせや特典のご案内（予定）は、メールまたは LINE で登録した方にお送りします。",
  /** 注記（仮）。LINE の友だち追加を出していないとき（LINE に触れない） */
  noteMailOnly:
    "X のフォローは、事前登録（メール）とは別です。公開のお知らせや特典のご案内（予定）は、メールで登録した方にお送りします。",
  /** 外部サイトに移ることの案内（スクリーンリーダー用） */
  external: "（X が開きます）",
} as const;

/** 注記。LINE の友だち追加を出しているかどうかで、LINE に触れるかを切り替える */
export function xFollowNote(lineEnabled: boolean): string {
  return lineEnabled ? X_FOLLOW_COPY.noteWithLine : X_FOLLOW_COPY.noteMailOnly;
}
