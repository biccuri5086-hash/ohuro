# Gate 3 H4: コイン収支の試算（仮値。標準ライブラリのみ）
# 実行: python3 -I economy_sim.py
import math
import random

DAYS = 30
BATH = 1000
PHOTO_MULT = 1.25
PULL = 1000
TEN_COST = 10000
TEN_PULLS = 11
SSR_EACH = 0.005
PITY = 100
TRIALS = 20000
random.seed(20261223)


def monthly_income(bath_rate, photo_rate, extra_per_day=0):
    per_bath_day = BATH * (1 + (PHOTO_MULT - 1) * photo_rate)
    return DAYS * bath_rate * per_bath_day + DAYS * extra_per_day


def pulls_from_coins(coins):
    singles = coins / PULL
    tens = int(coins // TEN_COST) * TEN_PULLS + int((coins % TEN_COST) // PULL)
    return singles, tens


def coins_for_pulls(n):
    """n 回引くのに必要な最小のコイン（10 連を優先）"""
    tens = n // TEN_PULLS
    rest = n - tens * TEN_PULLS
    return tens * TEN_COST + rest * PULL


def level_cost(interp):
    # interp "to": 上がった後のレベルで段階を決める（Lv2〜10 が 500、Lv11〜20 が 600 …）
    # interp "from": 上がる前のレベルで段階を決める（Lv1〜10 から上げるのが 500 …、Lv99→100 は 1,400）
    total = 0
    for cur in range(1, 100):
        lv = cur + 1 if interp == "to" else cur
        band = (lv - 1) // 10  # 1-10 -> 0, 11-20 -> 1 ...
        total += 500 + 100 * band
    return total


def sim_target_full(n_ssr_items, pity_mode, copies=5):
    """特定の ★3 を copies 体そろえるまでの回数（モンテカルロ）
    pity_mode:
      none   天井なし
      spark  100 回ごとに好きな ★3 を 1 体もらえる（排出でカウントは戻らない）
      random 99 回 ★3 が出なければ 100 回目は ★3 確定（どの ★3 かはランダム）。★3 が出たらカウントを戻す
    """
    p_any = SSR_EACH * n_ssr_items
    results = []
    for _ in range(TRIALS):
        got = 0
        pulls = 0
        counter = 0
        while got < copies:
            pulls += 1
            counter += 1
            r = random.random()
            if pity_mode == "random" and counter >= PITY:
                # ★3 確定。どれかはランダム
                if random.randrange(n_ssr_items) == 0:
                    got += 1
                counter = 0
                continue
            if r < SSR_EACH:
                got += 1
                if pity_mode == "random":
                    counter = 0
            elif r < p_any:
                if pity_mode == "random":
                    counter = 0
            if pity_mode == "spark" and counter >= PITY and got < copies:
                got += 1
                counter = 0
        results.append(pulls)
    results.sort()
    mean = sum(results) / len(results)
    return mean, results[len(results) // 2], results[int(len(results) * 0.9)]


def p_at_least_one(p, n):
    return 1 - (1 - p) ** n


def main():
    out = []
    pr = out.append

    pr("## 1. 1 か月（30 日）の入浴コイン（ミッション・バトルなし）")
    pr("| 入浴する日の割合 | 撮影 0% | 撮影 50% | 撮影 100% |")
    pr("|---|---|---|---|")
    for b in (0.3, 0.5, 0.7, 1.0):
        row = [f"{int(b*100)}%"]
        for ph in (0.0, 0.5, 1.0):
            row.append(f"{monthly_income(b, ph):,.0f}")
        pr("| " + " | ".join(row) + " |")

    pr("")
    pr("## 2. 1 か月に引ける回数（入浴コインをすべてガチャに使った場合）")
    pr("| 入浴する日の割合 | 撮影 | 月の収入 | 単発換算 | 10 連でまとめた場合 |")
    pr("|---|---|---|---|---|")
    for b in (0.3, 0.5, 0.7, 1.0):
        for ph in (0.0, 1.0):
            inc = monthly_income(b, ph)
            s, t = pulls_from_coins(inc)
            pr(f"| {int(b*100)}% | {int(ph*100)}% | {inc:,.0f} | {s:.1f} 回 | {t} 回 |")

    pr("")
    pr("### ミッション・バトル・パスの上乗せ（1 日あたり。量は未定のため案）")
    pr("| 上乗せ（1 日） | 入浴 70%・撮影 50% の月収入 | 10 連でまとめた月の回数 |")
    pr("|---|---|---|")
    for extra in (0, 100, 300, 500):
        inc = monthly_income(0.7, 0.5, extra)
        pr(f"| {extra} | {inc:,.0f} | {pulls_from_coins(inc)[1]} 回 |")

    pr("")
    pr("## 3. 天井（100 連）に届くまで")
    need = coins_for_pulls(PITY)
    pr(f"- 100 回引くのに要るコイン（10 連 9 回＝99 回＋単発 1 回）: {need:,} コイン")
    pr("| 入浴する日の割合 | 撮影 | 1 日平均の収入 | 届くまでの日数（ガチャだけに使う） |")
    pr("|---|---|---|---|")
    for b in (0.3, 0.5, 0.7, 1.0):
        for ph in (0.0, 1.0):
            daily = monthly_income(b, ph) / DAYS
            pr(f"| {int(b*100)}% | {int(ph*100)}% | {daily:,.0f} | {need/daily:,.0f} 日 |")
    pr("- 初週のミッション 1 万〜1.5 万、事前登録の無料 10 連（11 回）を足すと、上の日数は約 10〜15 日分短くなる（初回だけ）")

    pr("")
    pr("## 4. ★3 の出やすさ（★3 は 1 品目 0.5%）")
    for n in (3, 6):
        p_any = SSR_EACH * n
        pr(f"- ★3 の品目が {n} 個（★3 全体 {p_any*100:.1f}%）")
        pr(f"  - 事前登録の 10 連（11 回）で ★3 がどれか 1 つ以上: {p_at_least_one(p_any, 11)*100:.1f}%、特定の 1 体: {p_at_least_one(SSR_EACH, 11)*100:.1f}%")
        pr(f"  - 30 回で ★3 がどれか 1 つ以上: {p_at_least_one(p_any, 30)*100:.1f}%、特定の 1 体: {p_at_least_one(SSR_EACH, 30)*100:.1f}%")
        pr(f"  - 100 回で（天井の手前で）★3 が 1 つも出ない: {(1-p_any)**99*100:.1f}%")

    pr("")
    pr("## 5. 特定の ★3 お湯わらしを完凸（5 体）するまで（モンテカルロ・各 20,000 回）")
    pr("| 天井の方式 | ★3 品目数 | 平均回数 | 中央値 | 9 割の人が届く回数 | 平均回数のコイン | 入浴 70%・撮影 50% での平均日数 |")
    pr("|---|---|---|---|---|---|---|")
    daily = monthly_income(0.7, 0.5) / DAYS
    for mode, label in (("none", "天井なし"), ("spark", "100 回ごとに好きな ★3"), ("random", "100 回目に ★3 確定（ランダム）")):
        for n in (3, 6):
            mean, med, p90 = sim_target_full(n, mode)
            coins = coins_for_pulls(round(mean))
            pr(f"| {label} | {n} | {mean:,.0f} | {med:,} | {p90:,} | {coins:,} | {coins/daily:,.0f} 日（約 {coins/daily/365:.1f} 年） |")
    pr("- 期待値の検算（天井なし）: 5 体 ÷ 0.5% = 1,000 回")

    pr("")
    pr("## 6. ★1・★2 の率（案）と、凸のそろいやすさ")
    pr("お湯わらし 10 体を ★1 4 体・★2 3 体・★3 3 体と仮定（案）。衣装（★3 のみ）は含めない。")
    pr("| 案 | ★1 全体 | ★2 全体 | ★3 全体 | ★1 の特定 1 体の完凸（平均回数） | ★2 の特定 1 体の完凸（平均回数） | 1 か月 23,625 コイン（約 25 回）での ★2 の期待数 |")
    pr("|---|---|---|---|---|---|---|")
    for name, r1, r2, r3 in (("案 1", 0.80, 0.185, 0.015), ("案 2", 0.885, 0.10, 0.015), ("案 3（★3 に衣装 3 品目を加えた場合）", 0.80, 0.17, 0.03)):
        e1 = 5 / (r1 / 4)
        e2 = 5 / (r2 / 3)
        pulls_m = pulls_from_coins(monthly_income(0.7, 0.5))[1]
        pr(f"| {name} | {r1*100:.1f}% | {r2*100:.1f}% | {r3*100:.1f}% | {e1:.0f} | {e2:.0f} | {pulls_m * r2:.1f} |")

    pr("")
    pr("## 7. 強化（1 体を Lv100 にする）")
    for interp, label in (("to", "上がった後のレベルで段階（Lv2〜10 が 500、Lv91〜100 が 1,400）"), ("from", "上がる前のレベルで段階（Lv1〜10 から上げるのが 500、Lv99→100 が 1,400）")):
        c = level_cost(interp)
        pr(f"- 解釈「{label}」: {c:,} コイン（99 回の強化）")
    c = level_cost("to")
    pr("| 入浴する日の割合 | 撮影 | 1 体を Lv100 にする日数（強化だけに使う） | 3 体（編成 1 組） |")
    pr("|---|---|---|---|")
    for b in (0.5, 0.7, 1.0):
        for ph in (0.0, 1.0):
            d = monthly_income(b, ph) / DAYS
            pr(f"| {int(b*100)}% | {int(ph*100)}% | {c/d:,.0f} 日 | {3*c/d:,.0f} 日 |")
    # Lv10 / 20 / 30 までの費用
    def cost_to(level):
        return sum(500 + 100 * ((lv - 1) // 10) for lv in range(2, level + 1))
    pr("- 途中までの費用（解釈「上がった後のレベル」）: " + "、".join(f"Lv{l} まで {cost_to(l):,}" for l in (10, 20, 30, 50)))
    pr(f"- 入浴 1 回（1,000）で上がる段数: Lv10 までは 2 段、Lv91 以降は 0.7 段（1,400 に届かず 1 段も上がらない日がある）")

    pr("")
    pr("## 8. 配分の例（入浴 70%・撮影 50%・上乗せなし＝月 23,625 コイン）")
    inc = monthly_income(0.7, 0.5)
    for name, g, l, f in (("ガチャ中心", 0.7, 0.2, 0.1), ("均等", 0.4, 0.4, 0.2), ("育成中心", 0.2, 0.7, 0.1)):
        gc, lc, fc = inc * g, inc * l, inc * f
        pr(f"- {name}（ガチャ {int(g*100)}%・強化 {int(l*100)}%・家具 {int(f*100)}%）: ガチャ {gc:,.0f}（10 連換算 {pulls_from_coins(gc)[1]} 回）、強化 {lc:,.0f}（Lv1 から約 {lc/550:.0f} 段。Lv10 台なら）、家具 {fc:,.0f}（500 の家具 {fc//500:.0f} 個）")

    pr("")
    pr("## 9. D-191-2 の目安「1 か月で約 30 回引ける」との照合")
    need30 = coins_for_pulls(30)
    pr(f"- 30 回に要るコイン: 単発で 30,000、10 連 2 回＋単発 8 回で {need30:,}")
    for b, ph in ((1.0, 0.0), (1.0, 1.0), (0.7, 0.5), (0.5, 0.0)):
        inc = monthly_income(b, ph)
        pr(f"- 入浴 {int(b*100)}%・撮影 {int(ph*100)}%: 月 {inc:,.0f} → {pulls_from_coins(inc)[1]} 回")

    pr("")
    pr("## 10. 月額パス（量は未定。1 日あたりの上乗せ案）")
    pr("| パスの上乗せ（1 日） | 入浴 70%・撮影 50% の月収入（パスなし 23,625） | 無料との差 | 天井（91,000）までの日数 |")
    pr("|---|---|---|---|")
    for extra in (0, 100, 200, 300, 500):
        inc = monthly_income(0.7, 0.5, extra)
        pr(f"| {extra} | {inc:,.0f} | {inc/monthly_income(0.7,0.5)*100-100:+.0f}% | {coins_for_pulls(PITY)/(inc/DAYS):,.0f} 日 |")

    print("\n".join(out))


if __name__ == "__main__":
    main()
