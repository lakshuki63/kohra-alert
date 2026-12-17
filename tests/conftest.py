import json
import os
import subprocess
import sys

import pytest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "src"))
sys.path.insert(0, os.path.join(ROOT, "ml"))
sys.path.insert(0, os.path.dirname(__file__))

import synthetic  # noqa: E402


@pytest.fixture(scope="session")
def dataset(tmp_path_factory):
    """Dataset built from synthetic weather and METAR reports."""
    import build_dataset
    from stations import STATIONS, season_range

    raw = tmp_path_factory.mktemp("raw")
    (raw / "weather").mkdir()
    (raw / "metar").mkdir()
    for k, st in enumerate(list(STATIONS)[:3]):
        reports = []
        for season in (2021, 2022, 2023, 2024, 2025):
            start, _ = season_range(season)
            hourly = synthetic.hourly_block(start + "T00:00", 24 * 40, seed=k * 100 + season)
            (raw / "weather" / f"{st}_{season}.json").write_text(json.dumps(hourly))
            reports += synthetic.metar_csv(hourly, st, seed=season).splitlines()[bool(reports):]
        (raw / "metar" / f"{st}.csv").write_text("\n".join(reports) + "\n")
    data = raw / "dataset.csv.gz"
    assert build_dataset.main(str(raw), str(data)) > 0
    return data


@pytest.fixture(scope="session")
def trained_model(dataset, tmp_path_factory):
    """Train on the synthetic dataset and return the model path."""
    out = tmp_path_factory.mktemp("model")
    subprocess.run(
        [sys.executable, os.path.join(ROOT, "ml", "train.py"), "--data", str(dataset), "--out", str(out), "--rounds", "300"],
        check=True,
        capture_output=True,
    )
    return out / "kohra_model.json"
