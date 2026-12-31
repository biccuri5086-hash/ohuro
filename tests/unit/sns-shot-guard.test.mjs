import { describe, expect, it } from "vitest";
import { blockWrites, isBlockedRequest } from "../../scripts/sns/shot-guard.mjs";

const at = (p) => `http://localhost:3000${p}`;

describe("スクショの撮影中に止める通信", () => {
  it.each([["POST", "/api/events"], ["POST", "/api/waitlist"], ["GET", "/api/events"], ["GET", "//api/events"], ["POST", "/yado"], ["put", "/x"], ["DELETE", "/x"]])("%s %s は止める", (m, p) => {
    expect(isBlockedRequest(m, at(p))).toBe(true);
  });
  it.each([["GET", "/yado"], ["GET", "/_next/static/a.js"], ["HEAD", "/yado"], ["GET", "/apiary.png"]])("%s %s は通す", (m, p) => {
    expect(isBlockedRequest(m, at(p))).toBe(false);
  });
  it("止める通信はサーバーに送らず、ほかは通す", async () => {
    let handler;
    const blocked = await blockWrites({ route: async (_pattern, h) => { handler = h; } });
    const send = (method, path) => {
      const done = [];
      handler({ request: () => ({ method: () => method, url: () => at(path) }), abort: () => done.push("abort"), continue: () => done.push("continue") });
      return done;
    };
    expect(send("POST", "/api/events")).toEqual(["abort"]);
    expect(send("GET", "/yado")).toEqual(["continue"]);
    expect(blocked).toEqual(["POST /api/events"]);
  });
});
