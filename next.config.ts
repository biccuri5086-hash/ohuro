import type { NextConfig } from "next";

const LAB_CSP = [
  "default-src 'self'",
  // Next.js のインライン スクリプトと、開発サーバーの eval、MediaPipe の WASM のため
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    const common = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      // 事前登録 LP ではカメラ等を使わない
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), interest-cohort=()" },
    ];
    return [
      { source: "/:path*", headers: common },
      // トークン付き URL を外部へ送らない。no-referrer だとフォーム送信の Origin が null になり同一オリジン検査に失敗するため same-origin を使う
      { source: "/confirm/:path*", headers: [{ key: "Referrer-Policy", value: "same-origin" }] },
      { source: "/unsubscribe/:path*", headers: [{ key: "Referrer-Policy", value: "same-origin" }] },
      { source: "/confirm", headers: [{ key: "Referrer-Policy", value: "same-origin" }] },
      { source: "/unsubscribe", headers: [{ key: "Referrer-Policy", value: "same-origin" }] },
      { source: "/survey", headers: [{ key: "Referrer-Policy", value: "same-origin" }] },
      { source: "/survey/:path*", headers: [{ key: "Referrer-Policy", value: "same-origin" }] },
      // 写真チェックの試作（Issue #38）: 画像を端末の外に出さないため、通信・画像の読み込み先を自分のオリジンに限る。
      // MediaPipe には利用状況を外部へ送る処理が含まれるため、connect-src 'self' で止める（lab/assets.json）
      { source: "/lab/:path*", headers: [{ key: "Content-Security-Policy", value: LAB_CSP }, { key: "X-Robots-Tag", value: "noindex" }] },
    ];
  },
};

export default nextConfig;
