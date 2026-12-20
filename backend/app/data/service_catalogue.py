"""Sample master categories + sub-services for salon desks."""

from __future__ import annotations

import re

# (name, duration_minutes, price)
SAMPLE_CATALOGUE: list[dict] = [
    {
        "name": "Haircuts & Styling",
        "label": "Haircuts",
        "icon": "scissors",
        "sort_order": 10,
        "services": [
            ("Men's Haircut", 30, 800),
            ("Women's Haircut", 45, 1200),
            ("Boy's Haircut", 30, 700),
            ("Girl's Haircut", 30, 800),
            ("Women's Fringe Cut", 15, 600),
            ("Bob Cut", 45, 450),
            ("Feather Cut", 45, 500),
            ("Hair Styling", 30, 300),
            ("Hair Trim", 20, 250),
            ("Kids Haircut", 25, 150),
            ("Layer Cut", 45, 500),
        ],
    },
    {
        "name": "Hair Wash & Conditioning",
        "label": "Hair Wash",
        "icon": "droplets",
        "sort_order": 20,
        "services": [
            ("Normal Hair Wash", 15, 150),
            ("Shampoo & Conditioning", 25, 250),
            ("Deep Conditioning", 40, 500),
            ("Hair Spa Wash", 45, 700),
            ("Anti-Dandruff Wash", 30, 350),
        ],
    },
    {
        "name": "Hair Spa & Treatments",
        "label": "Hair Spa",
        "icon": "sparkles",
        "sort_order": 30,
        "services": [
            ("Basic Hair Spa", 60, 700),
            ("Advanced Hair Spa", 75, 1200),
            ("Keratin Treatment", 120, 2500),
            ("Smoothening", 120, 3000),
            ("Hair Botox", 120, 3500),
            ("Scalp Treatment", 45, 1000),
        ],
    },
    {
        "name": "Hair Coloring",
        "label": "Colour",
        "icon": "palette",
        "sort_order": 40,
        "services": [
            ("Global Hair Color", 90, 1500),
            ("Root Touch-Up", 45, 600),
            ("Highlights", 90, 1800),
            ("Balayage", 120, 3000),
            ("Fashion Hair Color", 90, 2000),
            ("Beard Coloring", 20, 300),
        ],
    },
    {
        "name": "Hair Straightening & Perming",
        "label": "Straighten",
        "icon": "wind",
        "sort_order": 50,
        "services": [
            ("Hair Straightening", 120, 2500),
            ("Hair Rebonding", 150, 3000),
            ("Permanent Curls", 120, 2500),
            ("Hair Smoothening", 120, 3000),
        ],
    },
    {
        "name": "Beard & Moustache",
        "label": "Beard",
        "icon": "user",
        "sort_order": 60,
        "services": [
            ("Beard Trim", 15, 100),
            ("Beard Styling", 20, 200),
            ("Clean Shave", 15, 100),
            ("Moustache Trim", 10, 50),
            ("Beard Spa", 30, 350),
        ],
    },
    {
        "name": "Facial & Skin Care",
        "label": "Facial",
        "icon": "smile",
        "sort_order": 70,
        "services": [
            ("Basic Facial", 45, 600),
            ("Gold Facial", 60, 900),
            ("Diamond Facial", 75, 1200),
            ("Cleanup", 30, 400),
            ("Fruit Facial", 45, 700),
            ("Anti-Acne Facial", 60, 1000),
        ],
    },
    {
        "name": "Manicure & Pedicure",
        "label": "Nails",
        "icon": "hand",
        "sort_order": 80,
        "services": [
            ("Basic Manicure", 30, 300),
            ("Spa Manicure", 45, 600),
            ("Basic Pedicure", 40, 400),
            ("Spa Pedicure", 55, 800),
            ("Nail Polish", 15, 100),
        ],
    },
    {
        "name": "Threading & Waxing",
        "label": "Waxing",
        "icon": "thread",
        "sort_order": 90,
        "services": [
            ("Eyebrow Threading", 10, 50),
            ("Upper Lip", 5, 30),
            ("Full Face Threading", 20, 150),
            ("Full Arms Waxing", 30, 350),
            ("Half Legs Waxing", 25, 250),
            ("Full Legs Waxing", 40, 450),
            ("Full Body Waxing", 90, 1500),
        ],
    },
    {
        "name": "Makeup & Party Makeup",
        "label": "Makeup",
        "icon": "lipstick",
        "sort_order": 100,
        "services": [
            ("Basic Makeup", 45, 1000),
            ("Party Makeup", 60, 2000),
            ("Engagement Makeup", 90, 5000),
            ("Bridal Makeup", 150, 10000),
            ("Hairstyling for Events", 45, 800),
        ],
    },
    {
        "name": "Hair Extensions",
        "label": "Extensions",
        "icon": "layers",
        "sort_order": 110,
        "services": [
            ("Clip-in Extensions", 30, 1000),
            ("Hair Extension Installation", 90, 2500),
            ("Extension Removal", 30, 800),
        ],
    },
    {
        "name": "Special Packages",
        "label": "Packages",
        "icon": "gift",
        "sort_order": 120,
        "services": [
            ("Haircut + Hair Wash", 45, 350),
            ("Haircut + Beard Trim", 40, 350),
            ("Facial + Cleanup", 60, 900),
            ("Hair Spa + Haircut", 75, 1000),
            ("Complete Grooming Package", 90, 1500),
        ],
    },
]


def infer_for_whom(name: str = "", category: str = "") -> str:
    """Guess All / Women / Men from a service or category name."""
    title = str(name or "").lower()
    group = str(category or "").lower()
    text = f"{title} {group}"
    if re.search(r"\b(women'?s?|girls?|bridal)\b", title) or "makeup" in group:
        return "women"
    if re.search(r"\b(men'?s?|boys?|beard|moustache|mustache|shave)\b", text):
        return "men"
    if re.search(r"\b(women'?s?|girls?|bridal|makeup)\b", text):
        return "women"
    return "all"


def catalogue_suggestions() -> list[dict]:
    """Predefined categories and services. These are templates, not salon records."""
    return [
        {
            "name": pack["name"],
            "label": pack.get("label") or pack["name"],
            "icon": pack.get("icon"),
            "sortOrder": pack.get("sort_order", 0),
            "services": [
                {
                    "name": name,
                    "durationMinutes": duration,
                    "price": price,
                    "forWhom": infer_for_whom(name, pack["name"]),
                }
                for name, duration, price in pack["services"]
            ],
        }
        for pack in SAMPLE_CATALOGUE
    ]
