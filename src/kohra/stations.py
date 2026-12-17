"""North Indian fog-belt airports and the winters used for training.

METAR visibility at these airports is the training label, and the live track
record is scored against them. Coordinates are from the Iowa Environmental
Mesonet (IEM) station table.

Many of the smaller airports have little METAR data in the archive before
December 2023; `metrics.json` reports labelled hours per airport.
"""

STATIONS = {
    "VIDP": ("Delhi", 28.5665, 77.1031),
    "VILK": ("Lucknow", 26.7606, 80.8893),
    "VIAR": ("Amritsar", 31.7096, 74.7973),
    "VICG": ("Chandigarh", 30.6735, 76.7885),
    "VIJP": ("Jaipur", 26.8242, 75.8122),
    "VEPT": ("Patna", 25.5913, 85.0880),
    "VEBN": ("Varanasi", 25.4524, 82.8593),
    "VIAG": ("Agra", 27.1558, 77.9609),
    "VEGY": ("Gaya", 24.7443, 84.9512),
    "VIGR": ("Gwalior", 26.2333, 78.2500),
    "VEGK": ("Gorakhpur", 26.7500, 83.3667),
    "VIPT": ("Pantnagar", 29.0334, 79.4737),
    "VIBY": ("Bareilly", 28.3667, 79.4000),
    "VEAB": ("Prayagraj", 25.4400, 81.7340),
    "VISP": ("Sarsawa", 29.9939, 77.4253),
    "VIJU": ("Jammu", 32.6891, 74.8374),
    "VIDN": ("Dehradun", 30.1897, 78.1803),
    "VEKI": ("Kushinagar", 26.7760, 83.8890),
    "VILD": ("Ludhiana", 30.8547, 75.9526),
}

# The archive files some airports under an older code for part of the record.
ALIASES = {"VEBN": ["VIBN"]}

# Winter seasons by starting year: 2010 means Nov 2010 - Feb 2011.
FIRST_SEASON = 2010
LAST_SEASON = 2025
VAL_SEASONS = {2024}
TEST_SEASONS = {2025}


def codes(station: str) -> list:
    """Every archive code holding this airport's reports, current code first."""
    return [station, *ALIASES.get(station, [])]


def season_range(season: int):
    end_day = 29 if (season + 1) % 4 == 0 else 28
    return f"{season}-11-01", f"{season + 1}-02-{end_day}"
