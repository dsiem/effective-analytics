# Taxi data and asset sources

The read-only demo uses synthetic trips. The Databricks app builds its
snapshot from monthly NYC yellow taxi CSV files in
`/Volumes/samples/databricks/datasets/nyctaxi/tripdata/yellow/`.
The [NYC Taxi and Limousine Commission](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page)
publishes the trip records and explains the fields.

ZIP labels approximate where a trip started or ended. The app matches
coordinates to Census 2020 ZIP Code Tabulation Areas from
[NYC Open Data](https://data.cityofnewyork.us/City-Government/ZIP-Code-Tabulation-Areas/35j5-n34v).
The boundaries in `jobs/nyc-zcta.jsonl` can differ from postal addresses
and from ZIP boundaries at the time of the trip.

Map tiles and data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
Icons come from [Lucide 0.468.0](https://github.com/lucide-icons/lucide/tree/0.468.0/icons).
See the [Lucide license](lucide-LICENSE.txt).

## Historical taxi atlas

**Trip map → Explore taxi atlas** uses a fixed public dataset in both builds.
The date and ZIP filters apply to the GPS map only. The atlas contains
aggregates from the NYC TLC [January](https://d37ci6vzurychx.cloudfront.net/trip-data/yellow_tripdata_2016-01.parquet)
and [February](https://d37ci6vzurychx.cloudfront.net/trip-data/yellow_tripdata_2016-02.parquet)
2016 yellow taxi records and simplified [taxi zone boundaries](https://d37ci6vzurychx.cloudfront.net/misc/taxi_zones.zip).

Of 22,280,479 records, 22,143,509 have a pickup in those months, a duration
over zero and at most 24 hours, and positive finite distance and fare.
Only endpoints with a known zone appear on the map.

- Taxi tides subtracts drop-offs from pickups using each event's local clock.
  Each three-hour total is divided by 180 hours (60 days × 3 hours).
- Elastic city and Rivers of light group rides from six origins by pickup
  time and destination. They omit same-zone trips and groups with fewer
  than 30 rides. Median times are rounded to the nearest tenth of a minute.
  The dots encode measured medians. The deformed outlines and curved
  connections are illustrations, not observed street routes.

To regenerate the aggregates, download the three files above with their
original names. From their directory run
`uv run /path/to/apps/taxi-workbench/scripts/build-atlas.py`, then run
`pnpm exec oxfmt --write apps/taxi-workbench/client/src/features/gps/atlas/atlas.json`
from the repository root.
