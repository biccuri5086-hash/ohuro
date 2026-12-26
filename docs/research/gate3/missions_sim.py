"""ミッション・バトル限定の素材の収支の机上計算（すべて仮の値。実測ではない）。

使い方: python3 -I missions_sim.py
対応する決定の案: D-247-1〜3。仮定は MISSIONS_SIM.md を参照。
"""

PATTERNS = {"毎日": lambda d: True, "週5日": lambda d: d % 7 < 5, "1日おき": lambda d: d % 2 == 0}
ONE, TEN = 1000, 10000
STREAK = {3: ONE, 7: ONE, 14: ONE, 30: TEN}
DROPS = {"初級": (2, 0, 0), "中級": (10, 1, 0), "上級": (15, 5, 1)}  # 1 勝の素材 (A, B, C)
# Lv10, 20, ... 90 を超えるときの素材 (A, B, C)
NEED = {
    "初級": [(10, 0, 0), (20, 0, 0), (30, 0, 0)],
    "中級": [(150, 20, 0), (250, 25, 0), (350, 30, 0)],
    "上級": [(500, 150, 35), (600, 200, 40), (700, 250, 45)],
}
SHOP = (("A", 10, 500, 2, 7), ("B", 2, 1000, 1, 7), ("C", 1, 2000, 1, 2))  # 名前, 個数, 値段, 1日の回数, 週の日数


def material_totals():
    return tuple(sum(step[i] for steps in NEED.values() for step in steps) for i in range(3))


def wins_needed():
    """初級から順に、必要な素材を集める勝利数（下の素材の余りは次の段に回る）。"""
    total = 0
    stock = [0, 0, 0]
    for stage, steps in NEED.items():
        need = [sum(step[i] for step in steps) for i in range(3)]
        drop = DROPS[stage]
        wins = max(-(-(need[i] - stock[i]) // drop[i]) for i in range(3) if drop[i])
        total += wins
        stock = [stock[i] + drop[i] * wins - need[i] for i in range(3)]
    assert all(x >= 0 for x in stock)
    return total


def shop_only():
    """ショップだけで 1 体分を集める日数と代金。"""
    days, cost = 0, 0
    for need, (_, count, price, times, per_week) in zip(material_totals(), SHOP):
        buys = -(-need // count)
        cost += buys * price
        days = max(days, buys / times * 7 / per_week)
    return days, cost


def cumulative(n):
    """累計日数の節目（ログインと入浴で同じ形）。"""
    if n == 30 or n % 100 == 0:
        return TEN
    if n in (3, 7, 14, 21) or (n > 30 and n % 10 == 0):
        return ONE
    return 0


def pulls(coins):
    """コインをすべてガチャに使った場合の回数（10 連 = 10,000 コインで 11 回）。"""
    return int(coins // TEN) * 11 + int((coins % TEN) // ONE)


def simulate(bathes, days=180, photo=0.5):
    """アプリは毎日開く前提。ログイン日数と入浴日数は別々に数える。"""
    logins = baths = login_streak = bath_streak = areas = boss = week = 0
    done = set()
    coins = dict(bath=0.0, mission=0, battle=0)
    wins_total = 0

    def streak_reward(kind, length):
        if length in STREAK and (kind, length) not in done:
            done.add((kind, length))
            coins["mission"] += STREAK[length]

    for d in range(days):
        if d % 7 == 0:
            week = 0
        if d == 0:
            coins["mission"] += ONE * 2  # 初めてのバトル・初めての強化
        logins += 1
        login_streak += 1
        coins["mission"] += cumulative(logins)  # 累計ログイン
        streak_reward("login", login_streak)  # 連続ログイン
        if bathes(d):
            baths += 1
            bath_streak += 1
            week += 1
            coins["bath"] += 1000 + 250 * photo
            if baths == 1:
                coins["mission"] += TEN
            coins["mission"] += cumulative(baths)  # 累計入浴
            streak_reward("bath", bath_streak)  # 連続入浴
            if week == 4:
                coins["mission"] += ONE
            if (baths - 1) % 5 == 0 and areas < 6:  # 最初の区画は 1 回、残りは 5 回ずつ（D-263-1 の提案）
                areas += 1
                coins["mission"] += ONE + (TEN if areas == 6 else 0)
            wins = 5
        else:
            bath_streak = 0
            wins = 1
        coins["battle"] += wins * 20
        wins_total += wins
        if d % 7 == 6:
            boss += 1
            coins["mission"] += TEN if boss % 10 == 0 else ONE
    return coins, wins_total, boss


def main():
    for name, pattern in PATTERNS.items():
        coins, wins, boss = simulate(pattern)
        total = sum(coins.values())
        boss_coins = sum(TEN if i % 10 == 0 else ONE for i in range(1, boss + 1))
        no_battle = total - coins["battle"] - boss_coins - ONE
        per_week = wins / (180 / 7)
        need = wins_needed()
        print(
            f"{name}: 半年のコイン={total:,.0f} 回数={pulls(total)} "
            f"バトルなし={pulls(no_battle)} 入浴と撮影だけ={pulls(coins['bath'])} "
            f"勝利/週={per_week:.1f} Lv100まで1体={need / per_week:.1f}週 3体={3 * need / per_week:.1f}週"
        )

    days, cost = shop_only()
    print(f"素材の合計(A,B,C)={material_totals()} 必要な勝利={wins_needed()} ショップだけ={days:.0f}日 {cost:,}コイン")


if __name__ == "__main__":
    main()
