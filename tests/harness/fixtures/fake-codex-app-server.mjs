// テスト用の模擬 Codex App Server（標準入出力の JSONL）。本物の Codex は起動しない。
// 引数: ok（正常）/ error（rateLimits の取得でエラー）/ silent（応答しない）
const mode = process.argv[2] ?? "ok";
let buf = "";
process.stdin.on("data", (c) => {
  buf += c;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const msg = JSON.parse(buf.slice(0, nl));
    buf = buf.slice(nl + 1);
    if (mode === "silent") continue;
    if (msg.method === "initialize") {
      if (!msg.params?.clientInfo?.name) process.stdout.write(`${JSON.stringify({ id: msg.id, error: { message: "clientInfo" } })}\n`);
      else process.stdout.write(`${JSON.stringify({ id: msg.id, result: { userAgent: "fake" } })}\n`);
    } else if (msg.method === "account/rateLimits/read") {
      const reply =
        mode === "error"
          ? { id: msg.id, error: { message: "not logged in" } }
          : {
              id: msg.id,
              result: {
                rateLimits: {
                  primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 4102444800 },
                  secondary: { usedPercent: 64, windowDurationMins: 10080, resetsAt: 4103049600 },
                },
              },
            };
      process.stdout.write(`${JSON.stringify(reply)}\n`);
    }
  }
});
