// テスト用の模擬 `agy usage`。本物の Antigravity CLI は起動しない。
// 引数: ok（正常な表）/ fail（終了コード 1）/ hang（応答せず居続ける）/ garbage（読めない出力）
const mode = process.argv[2] ?? "ok";
if (mode === "hang") {
  setInterval(() => {}, 1000);
} else if (mode === "fail") {
  process.exit(1);
} else if (mode === "garbage") {
  console.log("Not signed in");
} else {
  console.log(["Model group        Limit     Left    Resets", "Gemini 3 Pro       5h        42%     2026-12-12T15:00Z"].join("\n"));
}
