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
