// 写真チェックに通ったことの控え（Issue #284）。撮影は入浴の前なので、入浴の記録ができて送り終わるまで、端末に短い間だけ残す。
// 残すのは「利用者の ID・日付・モデルの版」だけ。写真・画素・判定の点数は残さない。コインの量も持たない（量は DB が決める）。

export type PhotoPass = { userId: string; day: string; model: string };

export function serializePhotoPass(p: PhotoPass): string {
  return [p.userId, p.day, p.model].join("|");
}

/** 保存した文字列を読む。別の利用者・別の日（日本時間の朝 4 時区切り）・壊れた値は null */
export function parsePhotoPass(raw: string | null, userId: string, day: string): PhotoPass | null {
  const [savedUser, savedDay, model, ...rest] = (raw ?? "").split("|");
  if (rest.length > 0 || savedUser !== userId || savedDay !== day || !model || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(model)) return null;
  return { userId, day, model };
}
