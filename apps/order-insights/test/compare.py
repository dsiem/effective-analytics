"""Run captured SELECTs against the demo rows in a local Spark session."""

import json
import sys
from datetime import date

from pyspark.sql import SparkSession

data = json.load(sys.stdin)
spark = (
    SparkSession.builder.master("local[1]")
    .appName("order-insights-test")
    .config("spark.ui.enabled", "false")
    .config("spark.ui.showConsoleProgress", "false")
    .config("spark.sql.shuffle.partitions", "1")
    .getOrCreate()
)
try:
    for row in data["fixtures"]:
        if row["o_orderdate"] is not None:
            row["o_orderdate"] = date.fromisoformat(row["o_orderdate"])
    spark.createDataFrame(data["fixtures"]).createOrReplaceTempView("orders")
    results = []
    for query in data["queries"]:
        sql = query["statement"].replace(data["table"], "orders")
        args = {p["name"]: p["value"] for p in query["parameters"]}
        results.append([r.asDict() for r in spark.sql(sql, args=args).collect()])
    print(json.dumps(results))
finally:
    spark.stop()
