"""Fog-belt routes with approximate waypoints along the highway."""

ROUTES = {
    "yamuna-expressway": {
        "from": "Greater Noida",
        "to": "Agra",
        "name": "Yamuna Expressway (Greater Noida → Agra)",
        "waypoints": [[28.4744, 77.5040], [28.1250, 77.5550], [27.8000, 77.6400], [27.4924, 77.6737], [27.1767, 78.0081]],
    },
    "agra-lucknow-expressway": {
        "from": "Agra",
        "to": "Lucknow",
        "name": "Agra–Lucknow Expressway",
        "waypoints": [[27.1767, 78.0081], [27.0600, 78.5900], [26.7800, 79.0200], [26.8800, 79.6000], [27.0500, 79.9200], [26.7800, 80.4000], [26.8467, 80.9462]],
    },
    "delhi-chandigarh": {
        "from": "Delhi",
        "to": "Chandigarh",
        "name": "Delhi → Chandigarh (NH44)",
        "waypoints": [[28.7041, 77.1525], [28.9931, 77.0151], [29.3909, 76.9635], [29.6857, 76.9905], [29.9695, 76.8783], [30.3782, 76.7767], [30.7333, 76.7794]],
    },
    "delhi-jaipur": {
        "from": "Delhi Airport",
        "to": "Jaipur",
        "name": "Delhi → Jaipur (NH48)",
        "waypoints": [[28.5562, 77.1000], [28.4595, 77.0266], [28.2100, 76.8000], [27.8900, 76.2900], [27.7000, 76.2000], [27.3900, 75.9600], [26.9124, 75.7873]],
    },
    "delhi-amritsar": {
        "from": "Delhi",
        "to": "Amritsar",
        "name": "Delhi → Amritsar (NH44)",
        "waypoints": [[28.7041, 77.1525], [29.3909, 76.9635], [30.3782, 76.7767], [30.9010, 75.8573], [31.3260, 75.5762], [31.6340, 74.8723]],
    },
    "lucknow-varanasi": {
        "from": "Lucknow",
        "to": "Varanasi",
        "name": "Lucknow → Varanasi",
        "waypoints": [[26.8467, 80.9462], [26.2648, 82.0727], [25.7464, 82.6837], [25.3176, 82.9739]],
    },
}
