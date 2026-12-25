"""ミッション・バトル限定の素材の収支の机上計算（すべて仮の値。実測ではない）。

使い方: python3 -I missions_sim.py
対応する決定の案: D-247-1・D-247-2。仮定は MISSIONS_SIM.md を参照。
"""

PATTERNS = {"毎日": lambda d: True, "週5日": lambda d: d % 7 < 5, "1日おき": lambda d: d % 2 == 0}
ONE, TEN = 1000, 10000
STREAK = {3: ONE, 7: ONE, 14: ONE, 30: TEN}
MATERIAL_STEPS = [5 * k for k in range(1, 10)]  # Lv10, 20, ... 90 を超えるときの素材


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
    total = streak = areas = boss = week = 0
    done = set()
    coins = dict(bath=0.0, mission=0, battle=0)
    materials = 0
    for d in range(days):
        if d % 7 == 0:
            week = 0
        if d == 0:
            coins["mission"] += ONE * 2  # 初めてのバトル・初めての強化
        if bathes(d):
            total += 1
            streak += 1
            week += 1
            coins["bath"] += 1000 + 250 * photo
            if total == 1:
                coins["mission"] += TEN
            coins["mission"] += cumulative(total) * 2  # 累計ログインと累計入浴
            if streak in STREAK and streak not in done:
                done.add(streak)
                coins["mission"] += STREAK[streak] * 2  # 連続ログインと連続入浴
            if week == 4:
                coins["mission"] += ONE
            if total % 5 == 0 and areas < 6:
                areas += 1
                coins["mission"] += ONE + (TEN if areas == 6 else 0)
            wins = 5
        else:
            streak = 0
            wins = 1
        coins["battle"] += wins * 20
        materials += wins
        if d % 7 == 6:
            boss += 1
            coins["mission"] += TEN if boss % 10 == 0 else ONE
    return coins, materials, boss


def main():
    for name, pattern in PATTERNS.items():
        coins, materials, boss = simulate(pattern)
        total = sum(coins.values())
        boss_coins = sum(TEN if i % 10 == 0 else ONE for i in range(1, boss + 1))
        no_battle = total - coins["battle"] - boss_coins - ONE
        per_week = materials / (180 / 7)
        need = sum(MATERIAL_STEPS)
        print(
            f"{name}: 半年のコイン={total:,.0f} 回数={pulls(total)} "
            f"バトルなし={pulls(no_battle)} 入浴と撮影だけ={pulls(coins['bath'])} "
            f"素材/週={per_week:.1f} Lv100まで1体={need / per_week:.1f}週 3体={3 * need / per_week:.1f}週"
        )


if __name__ == "__main__":
    main()
