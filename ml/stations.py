"""Re-export: the station table lives in src/kohra so the Lambda can use it too."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src"))

from kohra.stations import (  # noqa: E402,F401
    ALIASES, FIRST_SEASON, LAST_SEASON, STATIONS, TEST_SEASONS, VAL_SEASONS, codes, season_range,
)
