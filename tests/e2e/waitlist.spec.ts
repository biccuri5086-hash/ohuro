import { readFileSync } from "node:fs";
import { E2E } from "../../playwright.config";
import { db, expect, outboxCount, submitSignup, test, uniqueEmail, waitForEmail } from "./helpers";

test.describe("LP の表示（G0-4）", () => {
  test("主要な表示内容があり、横スクロールが出ない", async ({ page }) => {
    await page.goto("/?ohuro_test=1");
    await expect(page.locator("h1")).toContainText("お風呂に入るのが、ちょっと楽しみになる。");
    await expect(page.getByText("開発中のアプリです・2027年春ごろ公開予定")).toBeVisible();
    await expect(page.getByText("画像はすべて開発中のコンセプトイメージです。")).toBeVisible();
    await expect(page.getByText("入浴したことを証明するものではありません")).toBeVisible();
    for (const q of ["無料で遊べますか？", "いつ公開されますか？", "iPhone・Androidで使えますか？", "ブラウザでも遊べますか？", "写真を送信する必要がありますか？", "事前登録すると何が届きますか？", "登録は解除できますか？"]) {
      await expect(page.getByText(q)).toBeVisible();
    }
    // アコーディオンを展開して既存の重要回答が維持されていることを確認（D-037 / Issue #140）
    await page.getByText("iPhone・Androidで使えますか？").click();
    await expect(page.getByText("App Store・Google Play での公開を目指していますが")).toBeVisible();
    await expect(page.getByText("PWA")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });

  test("プライバシーポリシーへのリンクが開く", async ({ page }) => {
    await page.goto("/privacy");
    await expect(page.locator("h1")).toHaveText("プライバシーポリシー（事前登録）");
    await expect(page.getByText("氏名・住所・電話番号・写真は取得しません。")).toBeVisible();
  });
});

test.describe("事前登録の流れ（G0-2 / G0-3 / G0-5）", () => {
  test("登録 → 確認メール → 確認 → アンケートまで完了し、広告の流入元が記録される", async ({ page }, info) => {
    const email = uniqueEmail("flow", info.project.name);
    await page.goto("/?utm_source=instagram&utm_medium=paid_social&utm_campaign=gate0&utm_content=ad_a_v1");
    await submitSignup(page, email);
    await expect(page.getByText("確認メールを送りました")).toBeVisible();

    const mail = await waitForEmail(email);
    // 確認ページを開くだけでは確認済みにならない（メールのリンク自動チェック対策）
    await page.goto(mail.confirmUrl);
    const [before] = await db()`select confirmed_at, utm_content from waitlist.signups where email_normalized = ${email}`;
    expect(before!.confirmed_at).toBeNull();
    expect(before!.utm_content).toBe("ad_a_v1");

    await page.getByRole("button", { name: "登録を確認する" }).click();
    await expect(page.locator("h1")).toHaveText("事前登録が完了しました");
    const [after] = await db()`select confirmed_at from waitlist.signups where email_normalized = ${email}`;
    expect(after!.confirmed_at).not.toBeNull();

    await page.getByRole("link", { name: "アンケートに答える（任意）" }).click();
    await page.check("input[name=photo_acceptance][value=conditional]");
    await page.check("input[name=interests][value=pet]");
    await page.getByRole("button", { name: "回答を送信する" }).click();
    await expect(page.locator("h1")).toHaveText("ご回答ありがとうございました");
    const [s] = await db()`select survey from waitlist.signups where email_normalized = ${email}`;
    expect(s!.survey).toEqual({ photo_acceptance: "conditional", interests: ["pet"] });
  });

  test("登録直後の画面に、送信元・件名・迷惑メールの案内があり、60 秒後に再送できる（Issue #272）", async ({ page }, info) => {
    const email = uniqueEmail("resend", info.project.name);
    await page.clock.install();
    await page.goto("/?ohuro_test=1");
    await submitSignup(page, email);
    await expect(page.getByText("確認メールを送りました")).toBeVisible();
    await expect(page.getByTestId("signup-done-sender")).toHaveText("おふろクエスト <noreply@mail.ohuro-e2e.example>");
    await expect(page.getByTestId("signup-done-subject")).toHaveText("【おふろクエスト】事前登録の確認をお願いします");
    await expect(page.getByText("迷惑メールフォルダ").first()).toBeVisible();
    const first = await waitForEmail(email);
    // 最初は再送ボタンを出さない
    await expect(page.getByRole("button", { name: "確認メールを再送する" })).toHaveCount(0);
    await expect(page.getByTestId("signup-done-resend")).toContainText("秒たつと");

    // 60 秒後にボタンが出る（画面の時計だけ進める。サーバー側の最短間隔は、保存した送信時刻を戻して満たす）
    await page.clock.fastForward(61_000);
    const button = page.getByRole("button", { name: "確認メールを再送する" });
    await expect(button).toBeVisible();
    await db()`update waitlist.signups set last_confirmation_sent_at = now() - interval '2 minutes' where email_normalized = ${email}`;
    await button.click();
    await expect(page.getByText("再送を受け付けました")).toBeVisible();
    const second = await waitForEmail(email, 2);
    expect(outboxCount(email)).toBe(2);
    expect(second.confirmUrl).not.toBe(first.confirmUrl);
    // ボタンは再送のあと、また待ち時間が過ぎるまで出ない
    await expect(button).toHaveCount(0);

    // 古いリンクは無効、最新のリンクは有効（再送の仕組みは既存のまま）
    await page.goto(first.confirmUrl);
    await expect(page.locator("h1")).toHaveText("このリンクは古くなっています");
    await expect(page.getByRole("button", { name: "登録を確認する" })).toHaveCount(0);
    await page.goto(second.confirmUrl);
    await page.getByRole("button", { name: "登録を確認する" }).click();
    await expect(page.locator("h1")).toHaveText("事前登録が完了しました");
  });

  test("画面からの再送は 2 回まで。サーバーの 1 日 3 通の上限も超えない", async ({ page }, info) => {
    const email = uniqueEmail("resend-cap", info.project.name);
    await page.clock.install();
    await page.goto("/?ohuro_test=1");
    await submitSignup(page, email);
    await expect(page.getByText("確認メールを送りました")).toBeVisible();
    for (let i = 1; i <= 2; i++) {
      await page.clock.fastForward(61_000);
      await db()`update waitlist.signups set last_confirmation_sent_at = now() - interval '2 minutes' where email_normalized = ${email}`;
      await page.getByRole("button", { name: "確認メールを再送する" }).click();
      await waitForEmail(email, i + 1);
    }
    await page.clock.fastForward(61_000);
    await expect(page.getByRole("button", { name: "確認メールを再送する" })).toHaveCount(0);
    await expect(page.getByTestId("signup-done-resend")).toContainText("これ以上できません");
    expect(outboxCount(email)).toBe(3);
    // 画面を介さない直接の再送も、最短間隔と上限で止まる（応答は同じ）
    for (let i = 0; i < 2; i++) {
      const res = await page.request.post("/api/waitlist", {
        headers: { origin: E2E.baseUrl },
        data: { email, consent: true, elapsedMs: 70_000, resend: true },
      });
      expect(res.status()).toBe(202);
    }
    expect(outboxCount(email)).toBe(3);
  });

  test("不正なメールアドレス・同意なしは送信前にエラーになり、保存されない", async ({ page }, info) => {
    await page.goto("/?ohuro_test=1");
    await submitSignup(page, "not-an-email");
    await expect(page.locator("form.signup-form .form-error")).toContainText("メールアドレスの形式が正しくありません");
    const email = uniqueEmail("noconsent", info.project.name);
    await page.fill("#email", email);
    await page.uncheck("input[name=consent]");
    await page.click("form.signup-form button[type=submit]");
    await expect(page.locator("form.signup-form .form-error")).toContainText("同意が必要です");
    const rows = await db()`select 1 from waitlist.signups where email_normalized = ${email}`;
    expect(rows).toHaveLength(0);
  });

  test("API 直接呼び出しでも不正なメールアドレスは 400", async ({ request }) => {
    const res = await request.post("/api/waitlist", {
      headers: { origin: E2E.baseUrl },
      data: { email: "bad@", consent: true, elapsedMs: 5000 },
    });
    expect(res.status()).toBe(400);
  });

  test("確認リンクの再利用は「確認済み」と表示し、確認は1回だけ数える", async ({ page }, info) => {
    const email = uniqueEmail("reuse", info.project.name);
    await page.goto("/");
    await submitSignup(page, email);
    const mail = await waitForEmail(email);
    await page.goto(mail.confirmUrl);
    await page.getByRole("button", { name: "登録を確認する" }).click();
    // 1 回目の送信（POST → 303 → 結果ページ）が完了するまで待つ。待たずに次の goto に進むと、
    // 送信と遷移が競合し、どちらの確認が先に届くかがブラウザごとに変わる（Issue #179）
    await expect(page.locator("h1")).toHaveText("事前登録が完了しました");
    await page.goto(mail.confirmUrl);
    await expect(page.locator("h1")).toHaveText("この登録は確認済みです");
    await expect(page.getByRole("button", { name: "登録を確認する" })).toHaveCount(0);
    const [n] = await db()`select count(*)::int as n from waitlist.tokens
      where purpose = 'survey' and signup_id = (select id from waitlist.signups where email_normalized = ${email})`;
    expect(n!.n).toBe(1); // 確認の処理は 1 回だけ
  });

  test("期限切れの確認リンクは期限切れと表示する", async ({ page }, info) => {
    const email = uniqueEmail("expired", info.project.name);
    await page.goto("/");
    await submitSignup(page, email);
    const mail = await waitForEmail(email);
    await db()`
      update waitlist.tokens set created_at = now() - interval '2 days', expires_at = now() - interval '1 day'
      where purpose = 'confirm' and signup_id = (select id from waitlist.signups where email_normalized = ${email})`;
    await page.goto(mail.confirmUrl);
    await expect(page.locator("h1")).toHaveText("確認リンクの有効期限が切れています");
    await expect(page.getByRole("button", { name: "登録を確認する" })).toHaveCount(0);
  });

  test("古いリンクから登録フォームへ進める。開いたあとに再送されたリンクは、押すと古いと案内する（Issue #283）", async ({ page }, info) => {
    const email = uniqueEmail("superseded", info.project.name);
    await page.goto("/?ohuro_test=1");
    await submitSignup(page, email);
    const first = await waitForEmail(email);
    await page.goto(first.confirmUrl);
    await expect(page.getByRole("button", { name: "登録を確認する" })).toBeVisible();

    // 確認ページを開いたまま、別の画面で再送した
    await db()`update waitlist.signups set last_confirmation_sent_at = now() - interval '2 minutes' where email_normalized = ${email}`;
    const resend = await page.request.post("/api/waitlist", {
      headers: { origin: E2E.baseUrl },
      data: { email, consent: true, elapsedMs: 70_000, resend: true },
    });
    expect(resend.status()).toBe(202);
    const second = await waitForEmail(email, 2);
    await page.getByRole("button", { name: "登録を確認する" }).click();
    await expect(page).toHaveURL(/\/confirm\/result\?status=superseded$/);
    await expect(page.locator("h1")).toHaveText("このリンクは古くなっています");

    // 古いリンクを開き直すと、ボタンの代わりに案内と登録フォームへの入口が出る。メールアドレスは出さない
    await page.goto(first.confirmUrl);
    await expect(page.locator("h1")).toHaveText("このリンクは古くなっています");
    await expect(page.getByRole("button", { name: "登録を確認する" })).toHaveCount(0);
    expect(await page.content()).not.toContain(email);
    await page.getByRole("link", { name: "もう一度登録する" }).click();
    await expect(page).toHaveURL(/\/#signup$/);
    await expect(page.locator("#signup")).toBeInViewport();
    await expect(page.locator("#email")).toBeVisible();

    await page.goto(second.confirmUrl);
    await page.getByRole("button", { name: "登録を確認する" }).click();
    await expect(page.locator("h1")).toHaveText("事前登録が完了しました");
  });

  test("確認リンクの状態ごとの案内は、スマホ幅で横にはみ出さない（Issue #283）", async ({ page }, info) => {
    const email = uniqueEmail("unsub-confirm", info.project.name);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?ohuro_test=1");
    await submitSignup(page, email);
    const mail = await waitForEmail(email);
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.goto(mail.confirmUrl);
    await noOverflow();
    // 確認の前に配信停止した人には、登録完了とも、新しいメールを開くようにとも言わない
    await db()`update waitlist.tokens set used_at = now() where purpose = 'confirm' and signup_id = (select id from waitlist.signups where email_normalized = ${email})`;
    await db()`update waitlist.signups set unsubscribed_at = now() where email_normalized = ${email}`;
    await page.goto(mail.confirmUrl);
    await expect(page.locator("h1")).toHaveText("メールの配信を停止しています");
    await expect(page.getByRole("button", { name: "登録を確認する" })).toHaveCount(0);
    await noOverflow();
    for (const status of ["confirmed", "already_confirmed", "superseded", "unsubscribed", "expired", "invalid", "error", "__proto__"]) {
      await page.goto(`/confirm/result?status=${status}`);
      await expect(page.locator("h1")).not.toBeEmpty();
      await noOverflow();
    }
  });

  test("二重登録は1人として扱い、確認メールも重複して送らない", async ({ page }, info) => {
    const email = uniqueEmail("dup", info.project.name);
    await page.goto("/");
    await submitSignup(page, email);
    await waitForEmail(email);
    await page.goto("/");
    await submitSignup(page, email.toUpperCase());
    await expect(page.getByText("確認メールを送りました")).toBeVisible(); // 応答は同じ（登録の有無を推測させない）
    const rows = await db()`select count(*)::int as n from waitlist.signups where email_normalized = ${email}`;
    expect(rows[0]!.n).toBe(1);
    expect(outboxCount(email)).toBe(1);
  });

  test("宣伝メールの同意は確認ページで受信者が選んだ値だけを記録する", async ({ page }, info) => {
    const email = uniqueEmail("marketing", info.project.name);
    await page.goto("/");
    await page.locator("#signup").scrollIntoViewIfNeeded();
    await page.check("input[name=marketing]");
    await submitSignup(page, email);
    const mail = await waitForEmail(email);
    await page.goto(mail.confirmUrl);
    const box = page.locator("input[name=marketing_opt_in]");
    await expect(box).toBeChecked(); // 初期表示は登録フォームでの選択
    await box.uncheck();
    await page.getByRole("button", { name: "登録を確認する" }).click();
    await expect(page.locator("h1")).toHaveText("事前登録が完了しました");
    const [s] = await db()`select marketing_opt_in, marketing_opt_in_at from waitlist.signups where email_normalized = ${email}`;
    expect([s!.marketing_opt_in, s!.marketing_opt_in_at]).toEqual([false, null]);
  });

  test("配信停止と登録データの削除ができる", async ({ page }, info) => {
    const email = uniqueEmail("unsub", info.project.name);
    await page.goto("/");
    await submitSignup(page, email);
    const mail = await waitForEmail(email);
    await page.goto(mail.unsubscribeUrl);
    await page.getByRole("button", { name: "配信を停止する" }).click();
    await expect(page.locator("h1")).toHaveText("配信を停止しました");
    await page.goto(mail.unsubscribeUrl);
    await page.check("input[name=confirm_delete]");
    await page.getByRole("button", { name: "登録データを削除する" }).click();
    await expect(page.locator("h1")).toHaveText("登録データを削除しました");
    const rows = await db()`select 1 from waitlist.signups where email_normalized = ${email}`;
    expect(rows).toHaveLength(0);
  });
});

test.describe("データ保護と計測（G0-1 / G0-5）", () => {
  test("登録一覧を取得できる公開 API がない・他サイトからの送信は拒否", async ({ request }) => {
    for (const path of ["/api/waitlist", "/api/waitlist/confirm", "/api/events"]) {
      const res = await request.get(path);
      expect([404, 405]).toContain(res.status());
    }
    const cross = await request.post("/api/waitlist", { headers: { origin: "https://evil.example" }, data: { email: "x@ohuro-e2e.jp", consent: true, elapsedMs: 5000 } });
    expect(cross.status()).toBe(403);
  });

  test("広告 A / B の流入を区別して数え、テスト流入・テスト登録は集計から除外する", async ({ page, context }, info) => {
    // Codex 指摘 PR #33: 生のイベントではなく、集計ビュー（funnel_by_creative・signup_summary_by_creative）の値を確かめる。
    // 並行して動く他のテストと混ざらないよう、この実行だけの utm_content を使う
    const base = `e2e_${info.project.name.replace(/[^a-z0-9]/gi, "")}_${Date.now()}`;
    const adA = `${base}_a`;
    const adB = `${base}_b`;
    const lp = (ad: string, extra = "") => `/?utm_source=instagram&utm_medium=paid_social&utm_campaign=gate0&utm_content=${ad}${extra}`;

    // 通常の流入: A と B に 1 回ずつ。A から通常の登録 → 確認
    const email = uniqueEmail("ab", info.project.name);
    await page.goto(lp(adA));
    await submitSignup(page, email);
    await page.goto((await waitForEmail(email)).confirmUrl);
    await page.getByRole("button", { name: "登録を確認する" }).click();
    await expect(page.locator("h1")).toHaveText("事前登録が完了しました");
    const pB = await context.newPage();
    await pB.goto(lp(adB));

    // テスト流入: A へのテスト訪問（?ohuro_test=1）と、B からのテスト用アドレス（+ohuro-test）での登録 → 確認。
    // 試験する人は LP を ?ohuro_test=1 付きで開く運用（EXPERIMENT_PLAN.md 4.4）。付けずに開いた訪問は通常の訪問として数えられる
    const pTest = await context.newPage();
    await pTest.goto(lp(adA, "&ohuro_test=1"));
    const testEmail = uniqueEmail("abtest", info.project.name).replace("@", "+ohuro-test@");
    const pTestSignup = await context.newPage();
    await pTestSignup.goto(lp(adB, "&ohuro_test=1"));
    await submitSignup(pTestSignup, testEmail);
    await pTestSignup.goto((await waitForEmail(testEmail)).confirmUrl);
    await pTestSignup.getByRole("button", { name: "登録を確認する" }).click();
    await expect(pTestSignup.locator("h1")).toHaveText("事前登録が完了しました");

    const funnel = async (ad: string) => {
      const [r] = await db()`select lp_sessions, signups_created, signups_confirmed from waitlist.funnel_by_creative where utm_content = ${ad}`;
      return r ? [Number(r.lp_sessions), Number(r.signups_created), Number(r.signups_confirmed)] : [0, 0, 0];
    };
    // A: 通常の訪問 1・登録 1・確認 1（テスト訪問は数えない）。B: 通常の訪問 1（テスト登録は数えない）
    await expect.poll(() => funnel(adA)).toEqual([1, 1, 1]);
    await expect.poll(() => funnel(adB)).toEqual([1, 0, 0]);
    const summary = await db()`select utm_content, signups_total, signups_confirmed from waitlist.signup_summary_by_creative where utm_content in (${adA}, ${adB})`;
    expect(summary.map((r) => [r.utm_content, Number(r.signups_total), Number(r.signups_confirmed)])).toEqual([[adA, 1, 1]]);
    // 生のデータには、テストの記録も残っている（除外は集計の側で行う）
    const raw = await db()`select count(*)::int as n from waitlist.events where utm_content in (${adA}, ${adB}) and is_test`;
    expect(raw[0]!.n).toBeGreaterThan(0);
  });

  test("広告の媒体・配信面と LP の種類が、訪問・登録・確認に残る（Issue #282）", async ({ page }, info) => {
    const ad = `e2e_${info.project.name.replace(/[^a-z0-9]/gi, "")}_${Date.now()}_src`;
    const email = uniqueEmail("src", info.project.name);
    await page.goto(`/yado?utm_source=ig&utm_medium=paid_social&utm_campaign=gate0&utm_content=${ad}&utm_term=instagram_stories`);
    await submitSignup(page, email);
    await page.goto((await waitForEmail(email)).confirmUrl);
    await page.getByRole("button", { name: "登録を確認する" }).click();
    await expect(page.locator("h1")).toHaveText("事前登録が完了しました");

    const [signup] = await db()`select utm_source, utm_content, utm_term, lp from waitlist.signups where email_normalized = ${email}`;
    expect(signup).toEqual({ utm_source: "ig", utm_content: ad, utm_term: "instagram_stories", lp: "yado" });
    const funnel = () => db()`
      select lp, utm_source, utm_term, lp_sessions::int as visits, signups_created::int as created, signups_confirmed::int as confirmed
      from waitlist.funnel_by_source where utm_content = ${ad}`;
    await expect.poll(async () => [...(await funnel())]).toEqual([
      { lp: "yado", utm_source: "ig", utm_term: "instagram_stories", visits: 1, created: 1, confirmed: 1 },
    ]);
  });

  test("50% スクロール・登録ボタン押下・入力開始を広告別・日別に数え、テスト流入は除外する（G0-14）", async ({ page, context }, info) => {
    const base = `e2e_${info.project.name.replace(/[^a-z0-9]/gi, "")}_${Date.now()}`;
    const ad = `${base}_eng`;
    const adTest = `${base}_engtest`;
    const lp = (utm: string, extra = "") => `/?utm_source=instagram&utm_medium=paid_social&utm_campaign=gate0&utm_content=${utm}${extra}`;
    const daily = async (utm: string) => {
      const rows = await db()`
        select sum(lp_sessions)::int as lp, sum(scroll_50_sessions)::int as scroll, sum(cta_click_sessions)::int as cta,
               sum(form_start_sessions)::int as start, sum(engaged_sessions)::int as engaged
        from waitlist.funnel_by_creative_daily where utm_content = ${utm}`;
      const r = rows[0];
      return r && r.lp !== null ? [r.lp, r.scroll, r.cta, r.start, r.engaged] : [0, 0, 0, 0, 0];
    };

    await page.goto(lp(ad));
    // 半分まで読む → 50% スクロール（端数で届かないことがないよう、少し多めに）
    await page.evaluate(() => window.scrollTo(0, Math.ceil((document.documentElement.scrollHeight - window.innerHeight) / 2) + 2));
    await page.locator('a.button-primary[href="#signup"]').first().click();
    await page.locator("#email").fill("x");
    await page.locator("#email").fill("xy"); // 入力を重ねても、同じタブでは入力開始は 1 回
    await expect.poll(() => daily(ad)).toEqual([1, 1, 1, 1, 1]);

    // テスト流入（?ohuro_test=1）は同じ操作をしても数えない
    const pTest = await context.newPage();
    await pTest.goto(lp(adTest, "&ohuro_test=1"));
    await pTest.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await pTest.locator('a.button-primary[href="#signup"]').first().click();
    await pTest.locator("#email").fill("t");
    await expect.poll(async () => (await db()`select count(*)::int as n from waitlist.events where utm_content = ${adTest} and is_test`)[0]!.n).toBeGreaterThanOrEqual(4);
    expect(await daily(adTest)).toEqual([0, 0, 0, 0, 0]);
  });

  test("理由別の件数のログ行（Bot 判定・再送・確認の失敗・確認ページの表示）が残り、個人情報を含まない（Issue #272）", async ({ page, request }, info) => {
    const email = uniqueEmail("metrics", info.project.name);
    // Bot 判定（入力欄に値がある）は、応答は同じで、件数だけが残る
    const bot = await request.post("/api/waitlist", {
      headers: { origin: E2E.baseUrl },
      data: { email: uniqueEmail("bot", info.project.name), consent: true, elapsedMs: 5000, website: "http://spam.example" },
    });
    expect(bot.status()).toBe(202);
    await page.goto("/");
    await submitSignup(page, email);
    const first = await waitForEmail(email);
    await db()`update waitlist.signups set last_confirmation_sent_at = now() - interval '2 minutes' where email_normalized = ${email}`;
    const resend = await request.post("/api/waitlist", {
      headers: { origin: E2E.baseUrl },
      data: { email, consent: true, elapsedMs: 70_000, resend: true },
    });
    expect(resend.status()).toBe(202);
    const second = await waitForEmail(email, 2);
    await page.goto(first.confirmUrl); // 古いリンク: 表示は「古いリンク」。ボタンがないため、確認は画面を通さずに送る
    await expect(page.locator("h1")).toHaveText("このリンクは古くなっています");
    const stale = await request.post("/api/waitlist/confirm", {
      headers: { origin: E2E.baseUrl },
      form: { token: new URL(first.confirmUrl).searchParams.get("token")! },
    });
    expect(stale.url()).toContain("status=superseded");
    await page.goto(second.confirmUrl);
    await page.getByRole("button", { name: "登録を確認する" }).click();
    await expect(page.locator("h1")).toHaveText("事前登録が完了しました");

    const metricLines = () =>
      readFileSync(E2E.serverLog, "utf8")
        .split("\n")
        .filter((l) => l.startsWith("[waitlist:metric] "))
        .map((l) => JSON.parse(l.slice("[waitlist:metric] ".length)) as Record<string, string>);
    const has = (metric: string, reason: string, source?: string) => metricLines().some((m) => m.metric === metric && m.reason === reason && (source === undefined || m.source === source));
    await expect.poll(() => has("register_result", "bot_honeypot", "form")).toBe(true);
    await expect.poll(() => has("register_result", "created", "form")).toBe(true);
    await expect.poll(() => has("register_result", "resent", "resend_button")).toBe(true);
    await expect.poll(() => has("confirm_page_view", "token_usable")).toBe(true);
    await expect.poll(() => has("confirm_page_view", "token_superseded")).toBe(true); // 再送で無効になった古いリンクの表示
    await expect.poll(() => has("confirm_result", "invalid_superseded")).toBe(true);
    await expect.poll(() => has("confirm_result", "confirmed")).toBe(true);
    for (const m of metricLines()) expect(Object.keys(m).every((k) => ["metric", "reason", "source"].includes(k))).toBe(true);
    // 確認ページを開くだけでは、確認の結果は増えない（GET では確定しない）
    const count = (metric: string) => metricLines().filter((m) => m.metric === metric).length;
    const results = count("confirm_result");
    const views = count("confirm_page_view");
    await page.goto(first.confirmUrl);
    await expect.poll(() => count("confirm_page_view")).toBe(views + 1);
    expect(count("confirm_result")).toBe(results);
  });

  test("サーバーのログにメールアドレス・トークン・接続文字列が出ていない", async () => {
    const log = readFileSync(E2E.serverLog, "utf8");
    expect(log).not.toMatch(/@ohuro-e2e\.jp/);
    expect(log).not.toMatch(/token=[A-Za-z0-9_-]{43}/);
    expect(log).not.toContain(E2E.databaseUrl);
    expect(log).not.toContain(E2E.rateLimitSecret);
  });
});
