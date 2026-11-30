import base64
import csv
import gzip
import hashlib
import hmac
import io
import math
import os
import random
import re
import secrets
import threading
import time
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
CSV_PATH = os.path.join(ROOT_DIR, "data", "ev_stations.csv")
EMBEDDED_CSV_GZ_B64 = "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"
PUBLIC_DIR = os.path.join(ROOT_DIR, "public")

LOCALITY_COORDS: Dict[str, tuple[float, float]] = {
    "APJ Abdul Kalam Road": (28.5975, 77.2133),
    "Aerocity": (28.5502, 77.1210),
    "Akshardham": (28.6181, 77.2794),
    "Alaknanda": (28.5269, 77.2533),
    "Alipur": (28.7983, 77.1332),
    "Anand Vihar": (28.6469, 77.3160),
    "Andrews Ganj / Khel Gaon": (28.5625, 77.2244),
    "Ashram Chowk": (28.5718, 77.2588),
    "Azadpur": (28.7077, 77.1802),
    "Babarpur": (28.6884, 77.2815),
    "Badarpur": (28.4932, 77.3033),
    "Badarpur / Mohan Cooperative": (28.5112, 77.2950),
    "Badli": (28.7383, 77.1436),
    "Bhikaji Cama Place": (28.5699, 77.1879),
    "Burari": (28.7536, 77.1998),
    "CR Park": (28.5393, 77.2485),
    "Chanakyapuri": (28.5956, 77.1856),
    "Connaught Place": (28.6315, 77.2167),
    "Defence Colony": (28.5733, 77.2329),
    "Delhi University / North Campus": (28.6946, 77.2145),
    "Dhaula Kuan": (28.5919, 77.1616),
    "Dilshad Garden": (28.6758, 77.3212),
    "Dwarka Mor": (28.6194, 77.0332),
    "Dwarka Sector 10": (28.5811, 77.0575),
    "Dwarka Sector 12": (28.5924, 77.0405),
    "Dwarka Sector 14": (28.6022, 77.0265),
    "Dwarka Sector 19": (28.5775, 77.0471),
    "Dwarka Sector 6": (28.5891, 77.0642),
    "Dwarka Sector 7": (28.5841, 77.0715),
    "GTB Nagar / Hudson Lane": (28.6980, 77.2069),
    "GTB Nagar / Kingsway Camp": (28.7014, 77.2063),
    "Gandhi Nagar": (28.6596, 77.2698),
    "Gole Market": (28.6335, 77.2065),
    "Golf Links": (28.6012, 77.2354),
    "Greater Kailash II": (28.5342, 77.2432),
    "Green Park": (28.5597, 77.2068),
    "Gujranwala Town": (28.7015, 77.1912),
    "Hauz Khas": (28.5494, 77.2001),
    "Hauz Khas Village": (28.5535, 77.1942),
    "IGI Airport / Aerocity": (28.5562, 77.1000),
    "IP Extension / Patparganj": (28.6288, 77.3025),
    "Indraprastha Estate": (28.6267, 77.2481),
    "Janakpuri": (28.6219, 77.0878),
    "Janakpuri / Virender Nagar": (28.6265, 77.0953),
    "Jangpura": (28.5826, 77.2413),
    "Janpath": (28.6258, 77.2191),
    "Jasola": (28.5416, 77.2877),
    "Jasola / Sarita Vihar": (28.5364, 77.2835),
    "Jor Bagh": (28.5877, 77.2153),
    "Kalkaji": (28.5388, 77.2584),
    "Kamla Nagar": (28.6815, 77.2041),
    "Karkardooma": (28.6490, 77.3036),
    "Karol Bagh": (28.6519, 77.1905),
    "Karol Bagh / Jhandewalan": (28.6458, 77.1995),
    "Karol Bagh / Rajendra Place": (28.6431, 77.1799),
    "Kashmere Gate": (28.6675, 77.2282),
    "Khan Market": (28.6001, 77.2270),
    "Kirti Nagar": (28.6548, 77.1419),
    "Lajpat Nagar": (28.5677, 77.2433),
    "Lajpat Nagar III": (28.5707, 77.2392),
    "Lajpat Nagar IV": (28.5644, 77.2405),
    "Laxmi Nagar": (28.6304, 77.2772),
    "Lodhi Colony": (28.5861, 77.2255),
    "Madhu Vihar / IP Extension": (28.6257, 77.3065),
    "Malcha Marg": (28.6022, 77.1897),
    "Malviya Nagar": (28.5335, 77.2116),
    "Mansarover Garden": (28.6452, 77.1337),
    "Mayur Vihar": (28.6054, 77.2952),
    "Mayur Vihar Phase 1": (28.6042, 77.2943),
    "Mayur Vihar Phase 2": (28.6135, 77.3068),
    "Mayur Vihar Phase 3": (28.6119, 77.3301),
    "Mayur Vihar Pocket 1": (28.6021, 77.2912),
    "Meet Nagar": (28.6967, 77.2943),
    "Model Town": (28.7058, 77.1939),
    "Moti Nagar": (28.6579, 77.1424),
    "Mukarba Chowk / Jahangirpuri": (28.7365, 77.1573),
    "Mukherjee Nagar": (28.7073, 77.2145),
    "Nangloi": (28.6828, 77.0645),
    "Naraina": (28.6263, 77.1394),
    "Narela": (28.8530, 77.0928),
    "Nehru Enclave / Kalkaji": (28.5464, 77.2518),
    "Nehru Place": (28.5491, 77.2533),
    "New Friends Colony": (28.5621, 77.2698),
    "Nirman Vihar / Laxmi Nagar": (28.6366, 77.2869),
    "Okhla Phase 1": (28.5236, 77.2816),
    "Okhla Phase 2": (28.5361, 77.2721),
    "Okhla Phase 3": (28.5504, 77.2683),
    "Paharganj / Central Delhi": (28.6448, 77.2112),
    "Panchsheel Park": (28.5425, 77.2166),
    "Paschim Vihar": (28.6692, 77.0938),
    "Patparganj": (28.6345, 77.3082),
    "Peeragarhi": (28.6797, 77.0926),
    "Pitampura": (28.6989, 77.1392),
    "Pitampura / NSP": (28.6952, 77.1526),
    "Pitampura / Rani Bagh": (28.6873, 77.1306),
    "Preet Vihar": (28.6416, 77.2952),
    "Punjabi Bagh": (28.6689, 77.1319),
    "Pusa Institute / Rajendra Nagar": (28.6382, 77.1631),
    "RK Puram": (28.5660, 77.1767),
    "Rabindra Nagar": (28.5988, 77.2248),
    "Rafi Marg": (28.6186, 77.2102),
    "Rajinder Nagar": (28.6398, 77.1852),
    "Rajouri Garden": (28.6422, 77.1219),
    "Rohini Sector 10": (28.7145, 77.1142),
    "Rohini Sector 11": (28.7263, 77.1148),
    "Rohini Sector 16": (28.7385, 77.1173),
    "Rohini Sector 24": (28.7294, 77.0897),
    "Rohini Sector 3": (28.7024, 77.1140),
    "Rohini Sector 5 / Rithala": (28.7208, 77.1072),
    "Rohini Sector 7": (28.7115, 77.1195),
    "Rohini Sector 8": (28.7042, 77.1259),
    "Rohini Sector 9": (28.7161, 77.1264),
    "SDA / Hauz Khas": (28.5469, 77.1965),
    "Saket": (28.5245, 77.2066),
    "Saket / Saidulajab": (28.5189, 77.2021),
    "Samaipur": (28.7453, 77.1355),
    "Samaypur Badli": (28.7458, 77.1381),
    "Sansad Marg": (28.6227, 77.2121),
    "Sarai Kale Khan": (28.5892, 77.2569),
    "Sarojini Nagar": (28.5744, 77.1994),
    "Shahbad Dairy": (28.7514, 77.1157),
    "Shahdara": (28.6736, 77.2896),
    "Shahdara / Dilshad Garden": (28.6812, 77.3125),
    "Siri Fort / Asian Games Village": (28.5542, 77.2149),
    "South Extension": (28.5735, 77.2215),
    "South Extension I": (28.5707, 77.2211),
    "South Extension II": (28.5677, 77.2225),
    "Subhash Nagar": (28.6406, 77.1052),
    "Sukhdev Vihar / Okhla": (28.5608, 77.2725),
    "Tagore Garden": (28.6438, 77.1128),
    "Tilak Nagar": (28.6365, 77.0965),
    "Uttam Nagar": (28.6247, 77.0653),
    "Vasant Kunj": (28.5293, 77.1525),
    "Vasant Vihar": (28.5594, 77.1592),
    "Vishwas Nagar": (28.6632, 77.2951),
    "Wazirpur": (28.6989, 77.1672),
}


def deterministic_int(seed_str: str, mod: int) -> int:
    h = hashlib.sha256(seed_str.encode("utf-8")).hexdigest()
    return int(h[:8], 16) % mod


def parse_connectors(charger_type: str) -> List[str]:
    t = charger_type.lower()
    connectors = []
    if "ccs-2" in t or "ccs2" in t:
        connectors.append("CCS-2")
    if "type 2" in t:
        connectors.append("Type 2 AC")
    if "dc-001" in t or ("dc fast" in t and "ccs" not in t and "leccs" not in t and "ola" not in t):
        connectors.append("Bharat DC-001")
    if "chademo" in t:
        connectors.append("CHAdeMO")
    if "leccs" in t or "ather" in t:
        connectors.append("LECCS (Ather)")
    if "ola" in t:
        connectors.append("Ola Hypercharger")
    if "iec 60309" in t:
        connectors.append("IEC 60309")
    if "ac-001" in t:
        connectors.append("Bharat AC-001")
    if "smart socket" in t or "smart plug" in t or "3.3 kw" in t or "ac slow" in t:
        connectors.append("AC Smart Socket (3.3 kW)")
    if not connectors:
        connectors.append("Type 2 AC")
    return list(dict.fromkeys(connectors))


def parse_max_kw(speed_str: str, charger_type: str) -> float:
    nums = [float(x) for x in re.findall(r"(\d+(?:\.\d+)?)\s*kW", speed_str + " " + charger_type, re.I)]
    return max(nums) if nums else 15.0


def parse_tariff(pricing_str: str) -> tuple[int, int]:
    nums = [int(x) for x in re.findall(r"₹\s*(\d+)", pricing_str)]
    if len(nums) >= 2:
        return nums[0], nums[1]
    if len(nums) == 1:
        return nums[0], nums[0] + 3
    return 14, 18


def parse_network_group(operator: str) -> str:
    op = operator.lower()
    if "tata" in op:
        return "Tata Power EZ Charge"
    if "statiq" in op:
        return "Statiq"
    if "ather" in op:
        return "Ather Grid"
    if "ola" in op:
        return "Ola Electric"
    if "bajaj" in op:
        return "Bajaj Chetak"
    if "bolt" in op:
        return "Bolt.Earth"
    if "ndmc" in op or "eesl" in op:
        return "NDMC / EESL"
    if "jio" in op:
        return "Jio-bp Pulse"
    if "chargezone" in op:
        return "ChargeZone"
    if "brpl" in op or "bses" in op or "bypl" in op:
        return "BSES (BRPL / BYPL)"
    if "blusmart" in op:
        return "BluSmart Charge"
    if "zeon" in op:
        return "Zeon Charging"
    if "sunfuel" in op:
        return "Sunfuel Electric"
    return operator


def derive_amenities(name: str, address: str, locality: str) -> List[Dict[str, Any]]:
    text = f"{name} {address} {locality}".lower()
    if any(k in text for k in ["mall", "pacific", "ambience", "promenade", "vegas", "tdi", "moments", "unity", "v3s", "citywalk", "select", "ansal", "cross river", "emporio"]):
        return [
            {"type": "Shopping Centre", "name": f"{locality} Mall & Retail", "walkMinutes": 1},
            {"type": "Restroom", "name": "Mall Public Restrooms", "walkMinutes": 2},
            {"type": "Cafe", "name": "Food Court & Coffee Lounge", "walkMinutes": 2},
            {"type": "Seating Area", "name": "Indoor AC Waiting Lounge", "walkMinutes": 2},
        ]
    if any(k in text for k in ["hotel", "méridien", "maurya", "taj", "claridges", "hyatt", "imperial", "crowne", "holiday inn", "suryaa", "lalit", "eros hotel", "aloft", "marriott"]):
        return [
            {"type": "Cafe", "name": "Hotel Lobby Cafe & Dining", "walkMinutes": 1},
            {"type": "Restroom", "name": "Hotel Lobby Restrooms", "walkMinutes": 1},
            {"type": "Seating Area", "name": "Valet & Lobby Waiting Lounge", "walkMinutes": 1},
        ]
    if any(k in text for k in ["metro", "dmrc", "isbt", "railway"]):
        return [
            {"type": "Metro / Transit", "name": f"{locality} Metro Interchange", "walkMinutes": 2},
            {"type": "Restroom", "name": "Concourse Restrooms", "walkMinutes": 2},
            {"type": "Cafe", "name": "Station Kiosk & Beverages", "walkMinutes": 2},
            {"type": "Seating Area", "name": "Covered Concourse Seating", "walkMinutes": 2},
        ]
    if any(k in text for k in ["hospital", "max", "fortis", "ganga ram", "blk"]):
        return [
            {"type": "Hospital / Pharmacy", "name": "24/7 Pharmacy & Medical Care", "walkMinutes": 1},
            {"type": "Cafe", "name": "Hospital Cafeteria", "walkMinutes": 2},
            {"type": "Restroom", "name": "Visitor Block Restrooms", "walkMinutes": 2},
            {"type": "Seating Area", "name": "Visitor Waiting Pavilion", "walkMinutes": 1},
        ]
    if any(k in text for k in ["blue tokai", "chaayos"]):
        return [
            {"type": "Cafe", "name": "Blue Tokai / Chaayos Cafe", "walkMinutes": 1},
            {"type": "Restroom", "name": "Cafe & Market Restrooms", "walkMinutes": 1},
            {"type": "Seating Area", "name": "Cafe Seating & Wi-Fi", "walkMinutes": 1},
        ]
    if any(k in text for k in ["iocl", "bpcl", "hpcl", "petrol", "filling", "service station", "auto care"]):
        return [
            {"type": "Restroom", "name": "Fuel Station Restrooms", "walkMinutes": 1},
            {"type": "Cafe", "name": "In-Station Convenience Mart", "walkMinutes": 1},
            {"type": "Seating Area", "name": "Air & Tyre Care Bay Seating", "walkMinutes": 1},
        ]
    return [
        {"type": "Cafe", "name": f"{locality} Market Eateries", "walkMinutes": 3},
        {"type": "Shopping Centre", "name": f"{locality} Commercial Complex", "walkMinutes": 2},
        {"type": "Restroom", "name": "Public Convenience Facility", "walkMinutes": 3},
        {"type": "Seating Area", "name": "Shaded Market Seating", "walkMinutes": 2},
    ]


def build_ports(sid: str, connectors: List[str], max_kw: float, charger_type: str) -> List[Dict[str, Any]]:
    is_dual = "dual" in charger_type.lower() or len(connectors) > 1 or max_kw >= 50
    num_ports = 3 if (len(connectors) >= 3 or "superhub" in sid.lower()) else (2 if is_dual else 2)
    ports = []
    for p_idx in range(num_ports):
        conn = connectors[p_idx % len(connectors)]
        if conn in ["CCS-2", "CHAdeMO", "Ola Hypercharger", "LECCS (Ather)"]:
            power = max_kw
        elif "Type 2" in conn and max_kw >= 22:
            power = 22.0
        elif "DC-001" in conn:
            power = 15.0
        else:
            power = 3.3
        power = min(power, max_kw)
        roll = deterministic_int(f"{sid}-port-{p_idx}", 100)
        status = "Available" if roll < 60 else ("Occupied" if roll < 88 else "Out of Service")
        ports.append({
            "id": f"{sid}-P{p_idx + 1}",
            "label": f"Port {p_idx + 1}",
            "connector": conn,
            "powerKw": round(power, 1),
            "status": status,
            "reservedBy": None,
            "reservationExpiry": None,
        })
    if all(p["status"] == "Out of Service" for p in ports) and deterministic_int(sid + "keep", 10) > 1:
        ports[0]["status"] = "Available"
    return ports


def _get_csv_text() -> str:
    for candidate in (
        CSV_PATH,
        os.path.join(ROOT_DIR, "public", "data", "ev_stations.csv"),
        os.path.join(ROOT_DIR, "ev_stations.csv"),
    ):
        if os.path.isfile(candidate):
            with open(candidate, encoding="utf-8") as f:
                return f.read()
    return gzip.decompress(base64.b64decode(EMBEDDED_CSV_GZ_B64)).decode("utf-8")


def load_stations_from_csv() -> List[Dict[str, Any]]:
    rows = list(csv.DictReader(io.StringIO(_get_csv_text())))

    loc_counts: Dict[str, int] = {}
    stations: List[Dict[str, Any]] = []
    issue_pool = ["Cable Damaged", "Payment Terminal Down", "Screen Unresponsive", "Connector Latch Fault", "Parking Blocked"]
    sample_notes = [
        "Smooth fast charge, QR scan worked immediately.",
        "Clean bay and well-lit parking near entrance.",
        "Initiated via UPI without needing operator app.",
        "Slight queue during evening peak, steady output.",
        "Good voltage stability and accurate kWh metering.",
    ]

    for idx, row in enumerate(rows):
        sid = f"DEL-{idx + 1:03d}"
        loc = row["Locality"].strip()
        base_lat, base_lng = LOCALITY_COORDS.get(loc, (28.6139, 77.2090))
        c = loc_counts.get(loc, 0)
        loc_counts[loc] = c + 1
        if c > 0:
            angle = (c * 137.5) * math.pi / 180.0
            radius = 0.0022 * math.sqrt(c)
            lat = round(base_lat + radius * math.cos(angle), 5)
            lng = round(base_lng + radius * math.sin(angle), 5)
        else:
            lat = round(base_lat, 5)
            lng = round(base_lng, 5)

        connectors = parse_connectors(row["Charger Type"])
        max_kw = parse_max_kw(row["Charging Speed"], row["Charger Type"])
        t_min, t_max = parse_tariff(row["Pricing / Tariff"])
        is_247 = "24/7" in row["Status / Access"]
        network_group = parse_network_group(row["Operator / Network"])
        ports = build_ports(sid, connectors, max_kw, row["Charger Type"])
        amenities = derive_amenities(row["Station Name"], row["Address"], loc)

        has_fault = any(p["status"] == "Out of Service" for p in ports)
        total_48h = 6 + deterministic_int(sid + "chk", 18)
        fail_48h = (2 + deterministic_int(sid + "fail", 4)) if has_fault else deterministic_int(sid + "fail0", 2)
        success_48h = max(1, total_48h - fail_48h)
        active_issues: List[str] = []
        if has_fault:
            active_issues.append(issue_pool[deterministic_int(sid + "iss1", len(issue_pool))])

        check_ins = []
        for ci in range(3):
            is_ok = (ci < 2) or (not has_fault)
            tag = active_issues[0] if (not is_ok and active_issues) else None
            check_ins.append({
                "id": f"{sid}-CI-{ci + 1}",
                "driverName": ["Aarav M.", "Priya S.", "Rohan K.", "Neha V.", "Vikram D.", "Kabir T."][deterministic_int(f"{sid}-d-{ci}", 6)],
                "vehicle": ["Tata Nexon.ev", "MG ZS EV", "Ather 450X", "Ola S1 Pro", "Hyundai Ioniq 5", "Bajaj Chetak"][deterministic_int(f"{sid}-v-{ci}", 6)],
                "outcome": "Success" if is_ok else "Issue Reported",
                "issueTag": tag,
                "note": sample_notes[deterministic_int(f"{sid}-n-{ci}", len(sample_notes))] if is_ok else f"Reported {tag or 'port fault'} during plug-in attempt.",
                "hoursAgo": 2 + ci * 9 + deterministic_int(f"{sid}-h-{ci}", 6),
                "photoDataUrl": None,
            })

        voltage = 398 + deterministic_int(sid + "v", 14) if max_kw >= 15 else 228 + deterministic_int(sid + "v2", 8)
        occupied_cnt = sum(1 for p in ports if p["status"] == "Occupied")
        current_a = round((max_kw * 1000 / voltage) * (0.65 if occupied_cnt > 0 else 0.05), 1)
        temp_c = 34 + deterministic_int(sid + "t", 12) + (8 if has_fault else 0)
        error_code = "ConnectorLockFailure" if has_fault and deterministic_int(sid + "ec", 2) == 0 else ("GroundFailure" if has_fault else "NoError")

        stations.append({
            "id": sid,
            "name": row["Station Name"].strip(),
            "address": row["Address"].strip(),
            "locality": loc,
            "zone": row["Zone"].strip(),
            "pinCode": row["PIN Code"].strip(),
            "operator": row["Operator / Network"].strip(),
            "networkGroup": network_group,
            "chargerTypeRaw": row["Charger Type"].strip(),
            "chargingSpeedRaw": row["Charging Speed"].strip(),
            "supportedBrand": row["Supported Brand"].strip(),
            "pricingRaw": row["Pricing / Tariff"].strip(),
            "accessRaw": row["Status / Access"].strip(),
            "lat": lat,
            "lng": lng,
            "connectors": connectors,
            "maxKw": max_kw,
            "tariffMin": t_min,
            "tariffMax": t_max,
            "is247": is_247,
            "ports": ports,
            "amenities": amenities,
            "checkIns48hSuccess": success_48h,
            "checkIns48hTotal": total_48h,
            "activeIssues": active_issues,
            "recentCheckIns": check_ins,
            "dynamicTariffAdjustment": 0,
            "telemetry": {
                "ocppProtocol": "OCPP 2.0.1" if max_kw >= 30 else "OCPP 1.6J",
                "ocpiVersion": "OCPI 2.2.1",
                "voltageV": voltage,
                "currentA": current_a,
                "temperatureC": temp_c,
                "errorCode": error_code,
                "transformerLoadPct": 42 + deterministic_int(sid + "load", 48),
            },
        })
    return stations


class PlatformStore:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.stations: List[Dict[str, Any]] = load_stations_from_csv()
        self.last_sync_ms: int = int(time.time() * 1000)
        self.sync_latency_ms: int = 740
        self.simulate_stale: bool = False
        self.promo_consent: bool = True
        self.wallet_balance_inr: float = 1850.0
        self.ocpi_networks: Dict[str, bool] = {s["networkGroup"]: True for s in self.stations}
        self.reservations: List[Dict[str, Any]] = []
        self.transactions: List[Dict[str, Any]] = [
            {
                "id": "TXN-90812",
                "description": "Fast Charge Session (24.6 kWh)",
                "stationName": "Tata Power - Irwin Road Connaught Place",
                "networkGroup": "Tata Power EZ Charge",
                "amountInr": 492.0,
                "method": "UPI",
                "status": "Confirmed",
                "timestamp": int(time.time() * 1000) - 5 * 3600 * 1000,
            },
            {
                "id": "TXN-90788",
                "description": "20-Min Advance Slot Hold",
                "stationName": "Statiq - Defence Colony Hub",
                "networkGroup": "Statiq",
                "amountInr": 25.0,
                "method": "Digital Wallet",
                "status": "Confirmed",
                "timestamp": int(time.time() * 1000) - 26 * 3600 * 1000,
            },
        ]
        self.schedules: List[Dict[str, Any]] = [
            {
                "id": "SCH-101",
                "type": "Home Charger",
                "stationName": "Home Wallbox 7.4 kW (Delhi ToD Off-Peak)",
                "vehicleName": "Tata Nexon.ev LR (45 kWh)",
                "startHour": "23:00",
                "endHour": "05:00",
                "targetSoc": 90,
                "offPeakRate": 6.5,
                "estimatedSavingsInr": 218,
                "status": "Scheduled",
                "conflictReason": None,
            }
        ]
        self.fleet_units: List[Dict[str, Any]] = [
            {"id": "FLT-101", "fleetName": "BluSmart Airport Express", "vehicleModel": "Tata Xpres-T EV", "plateNumber": "DL-1ZC-4821", "connector": "Bharat DC-001", "socPct": 19, "priority": "Critical", "assignedDepotId": "DEL-099", "assignedDepotName": "BluSmart EV Charging Superhub - Aerocity", "kwhLastBatch": 142.5, "invoiceStatus": "Pending Batch"},
            {"id": "FLT-102", "fleetName": "BluSmart Airport Express", "vehicleModel": "MG ZS EV Fleet", "plateNumber": "DL-1ZC-5109", "connector": "CCS-2", "socPct": 31, "priority": "High", "assignedDepotId": "DEL-100", "assignedDepotName": "BluSmart EV Charging Superhub - Vasant Kunj", "kwhLastBatch": 198.2, "invoiceStatus": "Pending Batch"},
            {"id": "FLT-103", "fleetName": "Delhi Metro Last-Mile Logistics", "vehicleModel": "Tata Tigor EV", "plateNumber": "DL-1CE-8834", "connector": "Bharat DC-001", "socPct": 48, "priority": "Standard", "assignedDepotId": "DEL-027", "assignedDepotName": "REIL - Mohan Cooperative Industrial Estate", "kwhLastBatch": 112.0, "invoiceStatus": "Invoiced"},
            {"id": "FLT-104", "fleetName": "NCR Corporate Shuttle", "vehicleModel": "BYD e6 MPV", "plateNumber": "DL-1VC-2290", "connector": "CCS-2", "socPct": 24, "priority": "Critical", "assignedDepotId": "DEL-026", "assignedDepotName": "Tata Power - Okhla Phase 1 Charging Station", "kwhLastBatch": 234.8, "invoiceStatus": "Pending Batch"},
            {"id": "FLT-105", "fleetName": "QuickCommerce 2W Fleet", "vehicleModel": "Ather 450X Fleet", "plateNumber": "DL-3SE-7712", "connector": "LECCS (Ather)", "socPct": 62, "priority": "Standard", "assignedDepotId": "DEL-076", "assignedDepotName": "Ather Grid - Green Park Main Market", "kwhLastBatch": 38.4, "invoiceStatus": "Paid"},
        ]
        self.maintenance_tickets: List[Dict[str, Any]] = self._build_initial_tickets()
        self.ocpp_logs: List[Dict[str, Any]] = [
            {
                "id": "CMD-1",
                "stationId": "DEL-005",
                "stationName": "Tata Power - Irwin Road Connaught Place",
                "command": "Heartbeat.req",
                "result": "Accepted (OCPP 2.0.1 • 412ms)",
                "ts": int(time.time() * 1000) - 45000,
            }
        ]
        self.users: Dict[str, Dict[str, Any]] = {}
        self.sessions: Dict[str, str] = {}
        self._seed_users()

    @staticmethod
    def _hash_pw(password: str, salt: str) -> str:
        return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120000).hex()

    def _seed_users(self) -> None:
        op_email = os.getenv("OPERATOR_EMAIL", "ops.admin@voltgrid.in").strip().lower()
        op_pass = os.getenv("OPERATOR_PASSWORD", "VoltGrid#Ops2026")
        for email, name, role, pw in [
            ("driver@voltgrid.in", "Pradyumna S.", "driver", "driver123"),
            (op_email, "Delhi Grid Ops Admin", "operator", op_pass),
        ]:
            salt = secrets.token_hex(16)
            self.users[email] = {
                "id": f"USR-{len(self.users) + 101}",
                "email": email,
                "name": name,
                "role": role,
                "salt": salt,
                "pwHash": self._hash_pw(pw, salt),
            }

    def _build_initial_tickets(self) -> List[Dict[str, Any]]:
        techs = [
            "Rajesh Sharma (South/Central)",
            "Amit Verma (West/Dwarka)",
            "Sandeep Kumar (North/NW)",
            "Imran Ali (East/Shahdara)",
        ]
        faulted = [s for s in self.stations if any(p["status"] == "Out of Service" for p in s["ports"])][:10]
        tickets = []
        for idx, st in enumerate(faulted):
            port = next((p for p in st["ports"] if p["status"] == "Out of Service"), st["ports"][0])
            tickets.append({
                "id": f"TKT-{2400 + idx}",
                "stationId": st["id"],
                "stationName": st["name"],
                "zone": st["zone"],
                "portId": port["id"],
                "faultSource": "OCPP Telemetry" if idx % 2 == 0 else "Driver Check-In",
                "issueSummary": st["activeIssues"][0] if st["activeIssues"] else "Charging gun interlock fault",
                "errorCode": st["telemetry"]["errorCode"] if st["telemetry"]["errorCode"] != "NoError" else "ConnectorLockFailure",
                "priority": "Critical" if idx < 3 else ("High" if idx < 7 else "Normal"),
                "status": "Open" if idx < 2 else ("Dispatched" if idx < 6 else "In Progress"),
                "assignedTechnician": techs[idx % len(techs)],
                "createdAt": int(time.time() * 1000) - (idx + 1) * 1680000,
            })
        return tickets

    def tick_sync(self) -> None:
        with self.lock:
            now_ms = int(time.time() * 1000)
            # Expire reservations automatically
            for res in self.reservations:
                if res["status"] == "Active" and now_ms > res["expiresAt"]:
                    res["status"] = "Expired"
                    for st in self.stations:
                        if st["id"] == res["stationId"]:
                            for p in st["ports"]:
                                if p["id"] == res["portId"]:
                                    p["status"] = "Available"
                                    p["reservedBy"] = None
                                    p["reservationExpiry"] = None

            if self.simulate_stale:
                return

            # Simulate <5s OCPP/OCPI port state updates
            for _ in range(3):
                st = random.choice(self.stations)
                if st.get("underMaintenance"):
                    continue
                p = random.choice(st["ports"])
                if p.get("reservedBy"):
                    continue
                if p["status"] == "Available":
                    p["status"] = "Occupied"
                elif p["status"] == "Occupied":
                    p["status"] = "Available"
                occ = sum(1 for pt in st["ports"] if pt["status"] == "Occupied")
                st["telemetry"]["voltageV"] = (396 + random.randint(0, 14)) if st["maxKw"] >= 15 else (226 + random.randint(0, 10))
                st["telemetry"]["currentA"] = round((occ * st["maxKw"] * 1000) / 400 / 2.5, 1)
                st["telemetry"]["transformerLoadPct"] = min(96, max(32, st["telemetry"]["transformerLoadPct"] + random.choice([-2, 0, 2])))

            self.last_sync_ms = now_ms
            self.sync_latency_ms = random.randint(410, 1380)


store = PlatformStore()


def background_sync_worker() -> None:
    while True:
        time.sleep(3.5)
        try:
            store.tick_sync()
        except Exception:
            pass


threading.Thread(target=background_sync_worker, daemon=True).start()

app = FastAPI(title="VoltGrid Delhi EV Charging Platform")

allowed_origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "*").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health_check():
    with store.lock:
        return {"status": "ok", "stations": len(store.stations), "lastSyncMs": store.last_sync_ms}


class ReserveReq(BaseModel):
    stationId: str
    portId: str
    durationMinutes: int
    paymentMethod: str


class CancelResReq(BaseModel):
    reservationId: str


class CheckInReq(BaseModel):
    stationId: str
    driverName: str
    vehicleName: str
    outcome: str
    issueTag: Optional[str] = None
    note: str = ""
    photoDataUrl: Optional[str] = None


class ScheduleReq(BaseModel):
    type: str
    stationId: Optional[str] = None
    stationName: str
    vehicleName: str
    batteryKwh: float
    startHour: str
    endHour: str
    targetSoc: int


class OcppCmdReq(BaseModel):
    stationId: str
    command: str


class DynamicTariffReq(BaseModel):
    stationId: str
    deltaInr: float


class TicketUpdateReq(BaseModel):
    ticketId: str
    status: str
    technician: Optional[str] = None


class FleetPriorityReq(BaseModel):
    unitId: str
    priority: str


class BatchInvoiceReq(BaseModel):
    fleetName: Optional[str] = None


class PaymentRecordReq(BaseModel):
    stationId: str
    portId: str
    description: str
    stationName: str
    networkGroup: str
    amountInr: float
    method: str


class OcpiToggleReq(BaseModel):
    network: str


class ToggleBoolReq(BaseModel):
    value: bool


class WalletTopUpReq(BaseModel):
    amountInr: float


class RegisterReq(BaseModel):
    name: str
    email: str
    password: str
    role: str = "driver"


class LoginReq(BaseModel):
    email: str
    password: str


def _public_user(u: Dict[str, Any]) -> Dict[str, Any]:
    return {"id": u["id"], "email": u["email"], "name": u["name"], "role": u["role"]}


def require_user(authorization: Optional[str]) -> Dict[str, Any]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Please sign in to perform this action.")
    token = authorization[7:].strip()
    email = store.sessions.get(token)
    if not email or email not in store.users:
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    return store.users[email]


def require_operator(authorization: Optional[str]) -> Dict[str, Any]:
    user = require_user(authorization)
    if user["role"] != "operator":
        raise HTTPException(status_code=403, detail="Operator account required for this action.")
    return user


@app.post("/api/auth/register")
def register_user(req: RegisterReq):
    email = req.email.strip().lower()
    name = req.name.strip()
    if req.role and req.role != "driver":
        raise HTTPException(status_code=403, detail="Public registration is restricted to EV Driver accounts only.")
    role = "driver"
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    if len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")
    if not name:
        raise HTTPException(status_code=400, detail="Full name is required.")
    with store.lock:
        if email in store.users:
            raise HTTPException(status_code=409, detail="An account with this email already exists.")
        salt = secrets.token_hex(16)
        user = {
            "id": f"USR-{len(store.users) + 101}",
            "email": email,
            "name": name,
            "role": role,
            "salt": salt,
            "pwHash": store._hash_pw(req.password, salt),
        }
        store.users[email] = user
        token = secrets.token_urlsafe(32)
        store.sessions[token] = email
        return {"ok": True, "token": token, "user": _public_user(user)}


@app.post("/api/auth/login")
def login_user(req: LoginReq):
    email = req.email.strip().lower()
    with store.lock:
        user = store.users.get(email)
        if not user:
            raise HTTPException(status_code=401, detail="Invalid email or password.")
        candidate = store._hash_pw(req.password, user["salt"])
        if not hmac.compare_digest(candidate, user["pwHash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password.")
        token = secrets.token_urlsafe(32)
        store.sessions[token] = email
        return {"ok": True, "token": token, "user": _public_user(user)}


@app.post("/api/auth/logout")
def logout_user(authorization: Optional[str] = Header(default=None)):
    if authorization and authorization.startswith("Bearer "):
        token = authorization[7:].strip()
        with store.lock:
            store.sessions.pop(token, None)
    return {"ok": True}


@app.get("/api/auth/me")
def get_me(authorization: Optional[str] = Header(default=None)):
    with store.lock:
        user = require_user(authorization)
        return {"user": _public_user(user)}


@app.get("/api/state")
def get_state():
    with store.lock:
        now_ms = int(time.time() * 1000)
        return {
            "stations": store.stations,
            "lastSyncMs": store.last_sync_ms,
            "syncLatencyMs": store.sync_latency_ms,
            "simulateStale": store.simulate_stale,
            "isDataStale": (now_ms - store.last_sync_ms) > 5000,
            "serverNowMs": now_ms,
            "ocpiNetworks": store.ocpi_networks,
            "reservations": store.reservations,
            "transactions": store.transactions,
            "walletBalanceInr": store.wallet_balance_inr,
            "schedules": store.schedules,
            "maintenanceTickets": store.maintenance_tickets,
            "fleetUnits": store.fleet_units,
            "promoConsent": store.promo_consent,
            "ocppLogs": store.ocpp_logs,
        }


@app.post("/api/simulate-stale")
def set_stale(req: ToggleBoolReq):
    with store.lock:
        store.simulate_stale = req.value
        if not req.value:
            store.last_sync_ms = int(time.time() * 1000)
        return {"simulateStale": store.simulate_stale}


@app.post("/api/promo-consent")
def set_promo_consent(req: ToggleBoolReq):
    with store.lock:
        store.promo_consent = req.value
        return {"promoConsent": store.promo_consent}


@app.post("/api/ocpi/toggle")
def toggle_ocpi(req: OcpiToggleReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        require_operator(authorization)
        curr = store.ocpi_networks.get(req.network, True)
        store.ocpi_networks[req.network] = not curr
        return {"ocpiNetworks": store.ocpi_networks}


@app.post("/api/reserve")
def reserve_port(req: ReserveReq, authorization: Optional[str] = Header(default=None)):
    if req.durationMinutes not in (15, 20, 25, 30):
        raise HTTPException(status_code=400, detail="Reservation duration must be 15 to 30 minutes (FR-05).")
    with store.lock:
        require_user(authorization)
        st = next((s for s in store.stations if s["id"] == req.stationId), None)
        if not st:
            raise HTTPException(status_code=404, detail="Station not found")
        port = next((p for p in st["ports"] if p["id"] == req.portId), None)
        if not port:
            raise HTTPException(status_code=404, detail="Port not found")
        if port["status"] != "Available":
            return JSONResponse(status_code=409, content={"ok": False, "message": f"Conflict: {port['label']} is currently {port['status']}."})
        fee = 25.0
        if req.paymentMethod == "Digital Wallet" and store.wallet_balance_inr < fee:
            return JSONResponse(status_code=400, content={"ok": False, "message": "Insufficient EV Wallet balance for ₹25 hold."})
        if req.paymentMethod == "Digital Wallet":
            store.wallet_balance_inr = round(store.wallet_balance_inr - fee, 2)

        now_ms = int(time.time() * 1000)
        exp_ms = now_ms + req.durationMinutes * 60 * 1000
        port["status"] = "Occupied"
        port["reservedBy"] = "You (Driver)"
        port["reservationExpiry"] = exp_ms

        res = {
            "id": f"RES-{random.randint(10000, 99999)}",
            "stationId": st["id"],
            "stationName": st["name"],
            "portId": port["id"],
            "portLabel": port["label"],
            "connector": port["connector"],
            "durationMinutes": req.durationMinutes,
            "createdAt": now_ms,
            "expiresAt": exp_ms,
            "status": "Active",
            "bookingFeeInr": fee,
            "paymentMethod": req.paymentMethod,
        }
        store.reservations.insert(0, res)
        store.transactions.insert(0, {
            "id": f"TXN-{random.randint(10000, 99999)}",
            "description": f"{req.durationMinutes}-min Slot Reservation ({port['label']})",
            "stationName": st["name"],
            "networkGroup": st["networkGroup"],
            "amountInr": fee,
            "method": req.paymentMethod,
            "status": "Confirmed",
            "timestamp": now_ms,
        })
        return {"ok": True, "message": f"Reserved {port['label']} for {req.durationMinutes} minutes.", "reservation": res}


@app.post("/api/cancel-reservation")
def cancel_reservation(req: CancelResReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        require_user(authorization)
        res = next((r for r in store.reservations if r["id"] == req.reservationId), None)
        if not res or res["status"] != "Active":
            return {"ok": False}
        res["status"] = "Cancelled"
        for st in store.stations:
            if st["id"] == res["stationId"]:
                for p in st["ports"]:
                    if p["id"] == res["portId"]:
                        p["status"] = "Available"
                        p["reservedBy"] = None
                        p["reservationExpiry"] = None
        return {"ok": True}


@app.post("/api/session/pay")
def pay_session(req: PaymentRecordReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        require_user(authorization)
        if req.method == "Digital Wallet" and store.wallet_balance_inr < req.amountInr:
            return JSONResponse(status_code=400, content={"ok": False, "message": "Insufficient EV Wallet balance. Top up or use UPI/Card."})
        if req.method == "Digital Wallet":
            store.wallet_balance_inr = round(store.wallet_balance_inr - req.amountInr, 2)

        now_ms = int(time.time() * 1000)
        txn = {
            "id": f"TXN-{random.randint(10000, 99999)}",
            "description": req.description,
            "stationName": req.stationName,
            "networkGroup": req.networkGroup,
            "amountInr": round(req.amountInr, 2),
            "method": req.method,
            "status": "Confirmed",
            "timestamp": now_ms,
        }
        store.transactions.insert(0, txn)
        for st in store.stations:
            if st["id"] == req.stationId:
                for p in st["ports"]:
                    if p["id"] == req.portId:
                        p["status"] = "Available"
                        p["reservedBy"] = None
                        p["reservationExpiry"] = None
        return {"ok": True, "transaction": txn, "walletBalanceInr": store.wallet_balance_inr}


@app.post("/api/wallet/topup")
def topup_wallet(req: WalletTopUpReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        require_user(authorization)
        store.wallet_balance_inr = round(store.wallet_balance_inr + max(50, req.amountInr), 2)
        return {"walletBalanceInr": store.wallet_balance_inr}


@app.post("/api/checkin")
def submit_checkin(req: CheckInReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        user = require_user(authorization)
        st = next((s for s in store.stations if s["id"] == req.stationId), None)
        if not st:
            raise HTTPException(status_code=404, detail="Station not found")
        st["checkIns48hTotal"] += 1
        if req.outcome == "Success":
            st["checkIns48hSuccess"] += 1
        elif req.issueTag and req.issueTag not in st["activeIssues"]:
            st["activeIssues"].insert(0, req.issueTag)

        st["recentCheckIns"].insert(0, {
            "id": f"CI-{int(time.time() * 1000)}",
            "driverName": req.driverName or "Driver",
            "vehicle": req.vehicleName,
            "outcome": req.outcome,
            "issueTag": req.issueTag if req.outcome == "Issue Reported" else None,
            "note": req.note or ("Charged smoothly." if req.outcome == "Success" else f"Reported {req.issueTag}"),
            "hoursAgo": 0,
            "photoDataUrl": req.photoDataUrl,
        })

        ticket_created = None
        if req.outcome == "Issue Reported":
            tag = req.issueTag or "Reported Equipment Fault"
            st["underMaintenance"] = True
            st["telemetry"]["errorCode"] = "UnderVoltage" if tag == "Power Outage" else "DriverReportedFault"
            for p in st["ports"]:
                p["status"] = "Out of Service"
                p["reservedBy"] = None
                p["reservationExpiry"] = None

            port = st["ports"][0]
            ticket_created = {
                "id": f"TKT-{random.randint(3000, 9999)}",
                "stationId": st["id"],
                "stationName": st["name"],
                "zone": st["zone"],
                "portId": port["id"],
                "faultSource": "Driver Check-In",
                "issueSummary": f"{tag}: {req.note or 'Crowdsourced fault report'}",
                "errorCode": st["telemetry"]["errorCode"],
                "priority": "Critical" if tag in ("Power Outage", "Cable Damaged") else "High",
                "status": "Open",
                "assignedTechnician": "Auto-Dispatch Queue",
                "createdAt": int(time.time() * 1000),
            }
            store.maintenance_tickets.insert(0, ticket_created)
        return {"ok": True, "ticketCreated": ticket_created}


@app.post("/api/schedule")
def add_schedule(req: ScheduleReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        require_user(authorization)
        conflict = any(s["startHour"] == req.startHour for s in store.schedules)
        needed_kwh = max(5.0, ((req.targetSoc - 25) / 100.0) * req.batteryKwh)
        off_peak = 6.5 if req.type == "Home Charger" else 11.0
        savings = round(needed_kwh * (18.5 - off_peak))
        item = {
            "id": f"SCH-{random.randint(100, 999)}",
            "type": req.type,
            "stationId": req.stationId,
            "stationName": req.stationName,
            "vehicleName": req.vehicleName,
            "startHour": req.startHour,
            "endHour": req.endHour,
            "targetSoc": req.targetSoc,
            "offPeakRate": off_peak,
            "estimatedSavingsInr": savings,
            "status": "Conflict Detected" if conflict else "Scheduled",
            "conflictReason": f"Overlaps with existing {req.startHour} window" if conflict else None,
        }
        store.schedules.insert(0, item)
        return {"ok": True, "schedule": item}


@app.post("/api/ocpp-command")
def run_ocpp_command(req: OcppCmdReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        require_operator(authorization)
        st = next((s for s in store.stations if s["id"] == req.stationId), None)
        if not st:
            raise HTTPException(status_code=404, detail="Station not found")
        if req.command in ("SoftReset", "ClearDiagnostics"):
            for p in st["ports"]:
                if p["status"] == "Out of Service":
                    p["status"] = "Available"
            st["telemetry"]["errorCode"] = "NoError"
            st["telemetry"]["temperatureC"] = min(39, st["telemetry"]["temperatureC"])
        log = {
            "id": f"CMD-{int(time.time() * 1000)}",
            "stationId": st["id"],
            "stationName": st["name"],
            "command": f"{req.command}.req",
            "result": f"Accepted ({st['telemetry']['ocppProtocol']} • {random.randint(210, 490)}ms)",
            "ts": int(time.time() * 1000),
        }
        store.ocpp_logs.insert(0, log)
        store.ocpp_logs = store.ocpp_logs[:18]
        return {"ok": True, "log": log}


@app.post("/api/dynamic-tariff")
def set_dynamic_tariff(req: DynamicTariffReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        require_operator(authorization)
        st = next((s for s in store.stations if s["id"] == req.stationId), None)
        if not st:
            raise HTTPException(status_code=404, detail="Station not found")
        st["dynamicTariffAdjustment"] = round(req.deltaInr, 1)
        return {"ok": True}


@app.post("/api/tickets/update")
def update_ticket(req: TicketUpdateReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        require_operator(authorization)
        tkt = next((t for t in store.maintenance_tickets if t["id"] == req.ticketId), None)
        if not tkt:
            raise HTTPException(status_code=404, detail="Ticket not found")
        tkt["status"] = req.status
        if req.technician:
            tkt["assignedTechnician"] = req.technician
        if req.status == "Resolved":
            other_open = any(
                t["stationId"] == tkt["stationId"] and t["id"] != tkt["id"] and t["status"] != "Resolved"
                for t in store.maintenance_tickets
            )
            if not other_open:
                for st in store.stations:
                    if st["id"] == tkt["stationId"]:
                        st["underMaintenance"] = False
                        st["activeIssues"] = []
                        st["telemetry"]["errorCode"] = "NoError"
                        for p in st["ports"]:
                            if p["status"] == "Out of Service":
                                p["status"] = "Available"
        return {"ok": True}


@app.post("/api/fleet/priority")
def set_fleet_priority(req: FleetPriorityReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        require_operator(authorization)
        for u in store.fleet_units:
            if u["id"] == req.unitId:
                u["priority"] = req.priority
        return {"ok": True}


@app.post("/api/fleet/batch-invoice")
def batch_invoice(req: BatchInvoiceReq, authorization: Optional[str] = Header(default=None)):
    with store.lock:
        require_operator(authorization)
        count = 0
        for u in store.fleet_units:
            if u["invoiceStatus"] == "Pending Batch" and (not req.fleetName or u["fleetName"] == req.fleetName):
                u["invoiceStatus"] = "Invoiced"
                count += 1
        return {"ok": True, "invoicedCount": count}


@app.get("/api/csv")
def download_csv():
    if os.path.isfile(CSV_PATH):
        return FileResponse(CSV_PATH, media_type="text/csv", filename="ev_stations.csv")
    return Response(
        content=_get_csv_text(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="ev_stations.csv"'},
    )


if os.path.isdir(PUBLIC_DIR):
    app.mount("/", StaticFiles(directory=PUBLIC_DIR, html=True), name="public")
elif os.path.isfile(os.path.join(ROOT_DIR, "index.html")):
    app.mount("/", StaticFiles(directory=ROOT_DIR, html=True), name="public")
else:
    @app.get("/")
    def missing_public_notice():
        return JSONResponse(
            status_code=500,
            content={
                "error": "Frontend directory 'public/' is missing from the repository.",
                "fix": "Upload the 'public/' folder (index.html, styles.css, js/) to GitHub and redeploy.",
            },
        )


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("HOST", "0.0.0.0")
    port = int(os.getenv("PORT", "8080"))
    uvicorn.run("server:app", host=host, port=port, reload=False)
