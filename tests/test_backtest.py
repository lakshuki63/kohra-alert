import backtest


def test_folds_never_leak():
    seasons = list(range(2010, 2026))
    seen = []
    for held_out, val, train in backtest.folds(seasons):
        assert held_out != val and held_out not in train and val not in train
        assert sorted([held_out, val, *train]) == seasons
        seen.append(held_out)
    assert seen == seasons  # every winter is tested once


def test_newest_fold_is_the_shipped_split():
    from kohra.stations import FIRST_SEASON, LAST_SEASON, TEST_SEASONS, VAL_SEASONS

    held_out, val, _ = list(backtest.folds(range(FIRST_SEASON, LAST_SEASON + 1)))[-1]
    assert {held_out} == TEST_SEASONS and {val} == VAL_SEASONS


def test_backtest_on_synthetic_data(dataset):
    import pandas as pd

    r = backtest.run(pd.read_csv(dataset), rounds=40)
    assert [w["season"] for w in r["winters"]] == [2021, 2022, 2023, 2024, 2025]
    for w in r["winters"]:
        assert w["dense"]["pr_auc"] > w["dense"]["base_rate"]
        assert 0 <= w["dense"]["recall"] <= 1
