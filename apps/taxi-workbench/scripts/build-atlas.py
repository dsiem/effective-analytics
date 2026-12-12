# /// script
# dependencies = ["duckdb==2.0.1", "pyproj==3.8.0", "pyshp==3.1.14", "shapely==2.2.0"]
# ///
"""Run with uv from a directory containing the three TLC files in SOURCES.md."""

import json
import math
from pathlib import Path

import duckdb
import pyproj
import shapefile
import shapely
from shapely.ops import polylabel

ORIGIN_IDS = (161, 186, 230, 79, 132, 138)
HOURS_PER_PERIOD = 3
INITIAL_PERIOD = 15 // HOURS_PER_PERIOD
MINIMUM_TRIPS = 30
PERIOD_COUNT = 24 // HOURS_PER_PERIOD
DAYS = 60

db = duckdb.connect()
db.execute("""
    CREATE VIEW trips AS SELECT *
    FROM read_parquet(['yellow_tripdata_2016-01.parquet', 'yellow_tripdata_2016-02.parquet'])
    WHERE tpep_pickup_datetime >= '2016-01-01' AND tpep_pickup_datetime < '2016-03-01'
      AND tpep_dropoff_datetime > tpep_pickup_datetime
      AND tpep_dropoff_datetime <= tpep_pickup_datetime + INTERVAL '1 day'
      AND trip_distance > 0 AND isfinite(trip_distance)
      AND fare_amount > 0 AND isfinite(fare_amount)
""")
routes = db.execute(f"""
    SELECT PULocationID, DOLocationID, hour(tpep_pickup_datetime) // {HOURS_PER_PERIOD},
           round(median(epoch(tpep_dropoff_datetime - tpep_pickup_datetime)) / 60, 1),
           count(*)
    FROM trips
    WHERE PULocationID IN (161, 186, 79, 132, 138, 230)
      AND DOLocationID BETWEEN 1 AND 263 AND DOLocationID <> PULocationID
    GROUP BY 1, 2, 3 HAVING count(*) >= {MINIMUM_TRIPS} ORDER BY 1, 3, 2
""").fetchall()
balance = db.execute(f"""
    WITH events AS (
        SELECT PULocationID AS zone, hour(tpep_pickup_datetime) // {HOURS_PER_PERIOD} AS period, 1 AS delta FROM trips
        UNION ALL
        SELECT DOLocationID, hour(tpep_dropoff_datetime) // {HOURS_PER_PERIOD}, -1 FROM trips
    )
    SELECT zone, period, floor(sum(delta) / {DAYS * HOURS_PER_PERIOD} + 0.5) FROM events GROUP BY 1, 2
""").fetchall()
gaps = {(i, h): int(n) for i, h, n in balance}
to_degrees = pyproj.Transformer.from_crs(2263, 4326, always_xy=True)
scale = 6371000 * math.cos(math.radians(40.756))


def mercator(latitude):
    return math.asinh(math.tan(math.radians(latitude)))


def project(x, y):
    lon, lat = to_degrees.transform(x, y)
    return [
        round(scale * math.radians(lon + 73.981)),
        round(scale * (mercator(40.756) - mercator(lat))),
    ]


zones = []
with shapefile.Reader("taxi_zones.zip") as reader:
    for feature in reader.iterShapeRecords():
        record = feature.record
        tolerance = 62 if record.borough == "Manhattan" else 120
        parts = shapely.get_parts(shapely.geometry.shape(feature.shape).simplify(tolerance))
        center = polylabel(max(parts, key=lambda p: p.area), tolerance=45)
        zones.append({
            "i": record.LocationID,
            "n": record.zone,
            "d": [gaps.get((record.LocationID, h), 0) for h in range(PERIOD_COUNT)],
            "c": project(center.x, center.y),
            "p": [
                [[project(x, y) for x, y in ring.coords] for ring in shapely.get_rings(part)]
                for part in parts
            ],
        })

output = Path(__file__).resolve().parents[1] / "client/src/features/atlas/atlas.json"
output.write_text(json.dumps({
    "originIds": ORIGIN_IDS,
    "hoursPerPeriod": HOURS_PER_PERIOD,
    "initialPeriod": INITIAL_PERIOD,
    "minimumTrips": MINIMUM_TRIPS,
    "zones": zones,
    "routes": routes,
}))
