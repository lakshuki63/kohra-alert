"""North Indian fog-belt airports. METAR visibility at these is the training label."""

STATIONS = {
    "VIDP": ("Delhi", 28.5665, 77.1031),
    "VILK": ("Lucknow", 26.7606, 80.8893),
    "VIAR": ("Amritsar", 31.7096, 74.7973),
    "VICG": ("Chandigarh", 30.6735, 76.7885),
    "VIJP": ("Jaipur", 26.8242, 75.8122),
    "VEPT": ("Patna", 25.5913, 85.0880),
    "VEBN": ("Varanasi", 25.4524, 82.8593),
    "VIAG": ("Agra", 27.1558, 77.9609),
}

# Winter seasons by starting year: 2010 means Nov 2010 - Feb 2011.
FIRST_SEASON = 2010
LAST_SEASON = 2024
TEST_SEASONS = {2023, 2024}
VAL_SEASONS = {2022}


def season_range(season: int):
    end_day = 29 if (season + 1) % 4 == 0 else 28
    return f"{season}-11-01", f"{season + 1}-02-{end_day}"
