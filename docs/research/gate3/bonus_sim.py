"""D-337-1〜3 を足したときの、1 か月に配るコインの机上計算（すべて仮の値。実測ではない）。

使い方: python3 -I bonus_sim.py
対応する決定: D-337-1（時間通りボーナス）・D-337-2（月のスタンプ）・D-337-3（なでるのコイン）と、
残す D-247-1 の 2（通算の累計ログイン・累計入浴）・4（毎週の「週に 4 日入浴」。残すかは保留）。
仮定は MISSIONS_SIM.md の「D-337 を足したときの 1 か月のコイン」を参照。
連続ログイン・連続入浴（D-337-2 で MVP に出さない）、バトル・ボス（凍結。D-323-2）、町は入れない。
"""

ONE, TEN = 1000, 10000
DAYS, MONTH = 180, 30  # 半年。1 か月は 30 日として数える（暦の月の長さは使わない）
BATH, PHOTO = 1000, 250  # 入浴のコイン・撮影ボーナス（D-213-2。仮）
ON_TIME = 200  # 時間通りボーナス（D-337-1。仮）
STAMPS = {3: 500, 5: ONE, 7: ONE, 10: 2 * ONE}  # 月のスタンプ（D-337-2。仮。月の合計 4,500）
PET, PET_TIMES = 10, 3  # なでるのコイン 1 回・1 日の回数（D-337-3。仮。1 日最大 30）

PATTERNS = {
    "毎日": lambda d: True,
    "週5日": lambda d: d % 7 < 5,
    "1日おき": lambda d: d % 2 == 0,
    "週2日": lambda d: d % 7 in (1, 4),
    "週1日": lambda d: d % 7 == 3,
}


def cumulative(n):
    """通算の累計日数の節目（ログインと入浴で同じ形。D-247-1 の 2）。"""
    if n == 30 or n % 100 == 0:
        return TEN
    if n in (3, 7, 14, 21) or (n > 30 and n % 10 == 0):
        return ONE
    return 0


def simulate(bathes, on_time, pet_days, login_daily, photo=0.5):
    """1 か月（30 日）ごとの内訳の一覧を返す。

    on_time: 入浴した日のうち時間通りボーナスが付く割合（0〜1）
    pet_days: なでるのコインを上限まで受け取る日。"open"=アプリを開いた日すべて、"none"=受け取らない
    login_daily: True なら毎日アプリを開く。False なら入浴した日だけ開く
    """
    months = []
    logins = baths = 0
    on_time_acc = 0.0
    for d in range(DAYS):
        if d % MONTH == 0:
            months.append(dict(bath=0.0, first=0, cumulative=0, weekly=0, stamp=0, on_time=0, pet=0))
            month_baths = 0
        if d % 7 == 0:
            week = 0
        m = months[-1]
        bathed = bathes(d)
        opened = login_daily or bathed
        if opened:
            logins += 1
            m["cumulative"] += cumulative(logins)  # 累計ログイン
            if pet_days == "open":
                m["pet"] += PET * PET_TIMES
        if bathed:
            baths += 1
            month_baths += 1
            week += 1
            m["bath"] += BATH + PHOTO * photo
            if baths == 1:
                m["first"] += TEN  # 初めての入浴（D-247-1 の 1）
            m["cumulative"] += cumulative(baths)  # 累計入浴
            if week == 4:
                m["weekly"] += ONE  # 週に 4 日入浴（D-247-1 の 4）
            m["stamp"] += STAMPS.get(month_baths, 0)
            on_time_acc += on_time  # 割合どおりに付く日を均して数える
            if on_time_acc >= 1 - 1e-9:
                on_time_acc -= 1
                m["on_time"] += ON_TIME
    return months


def bonus_total(m):
    """D-337 で足したもの（時間通り・スタンプ・なでる）。"""
    return m["on_time"] + m["stamp"] + m["pet"]


def missions_total(m):
    """依頼の 5 つ（通算累計・毎週・スタンプ・時間通り・なでる）。"""
    return m["cumulative"] + m["weekly"] + bonus_total(m)


def main():
    print("| 入浴の頻度 | 時間通り | なでる | ログイン | D-337 の分（月） | 5 つの合計（月） | 入浴と撮影（月） | 総額（月） | 1 か月目の総額 |")
    print("|---|---|---|---|---|---|---|---|---|")
    cases = [
        (1.0, "open", True),
        (0.5, "open", True),
        (0.0, "none", False),
    ]
    for name, pattern in PATTERNS.items():
        for on_time, pet, login in cases:
            months = simulate(pattern, on_time, pet, login)
            later = months[1:]  # 2〜6 か月目（初めての入浴と最初の節目を除いた月）

            def span(f):
                lo, hi = min(f(m) for m in later), max(f(m) for m in later)
                return f"{lo:,.0f}" if lo == hi else f"{lo:,.0f}〜{hi:,.0f}"

            total = lambda m: m["bath"] + m["first"] + missions_total(m)  # noqa: E731
            first = months[0]
            print(
                f"| {name} | {on_time:.0%} | {'毎日 30' if pet == 'open' else 'なし'} | "
                f"{'毎日' if login else '入浴の日だけ'} | {span(bonus_total)} | {span(missions_total)} | "
                f"{span(lambda m: m['bath'])} | {span(total)} | {total(first):,.0f} |"
            )


if __name__ == "__main__":
    main()
