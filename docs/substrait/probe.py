"""Execute trusted, local Effective Query fixtures with pinned Arrow consumers."""

import json
import sys
from collections import Counter
from pathlib import Path

import pyarrow as pa
import pyarrow.substrait as acero
from datafusion import SessionContext, substrait


def field(index):
    return {
        "selection": {
            "directReference": {"structField": {"field": index}},
            "rootReference": {},
        }
    }


def example_bytes():
    required = "NULLABILITY_REQUIRED"
    nullable = "NULLABILITY_NULLABLE"
    schema = {
        "names": ["id", "score", "extra"],
        "struct": {
            "types": [
                {"i32": {"nullability": n}} for n in [required, nullable, required]
            ],
            "nullability": required,
        },
    }
    read = {"read": {"namedTable": {"names": ["scores"]}, "baseSchema": schema}}
    condition = {
        "scalarFunction": {
            "functionReference": 1,
            "arguments": [
                {"value": field(1)},
                {"value": {"literal": {"i32": 5}}},
            ],
            "outputType": {"bool": {"nullability": nullable}},
        }
    }
    project = {
        "input": {"filter": {"input": read, "condition": condition}},
        "expressions": [field(1), field(0)],
        "common": {"emit": {"outputMapping": [3, 4]}},
    }
    root = {"input": {"project": project}, "names": ["points", "player"]}
    plan = {
        "version": {"minorNumber": 85, "producer": "ea-probe"},
        "extensionUrns": [
            {
                "extensionUrnAnchor": 1,
                "urn": "extension:io.substrait:functions_comparison",
            }
        ],
        "extensions": [
            {
                "extensionFunction": {
                    "extensionUrnReference": 1,
                    "functionAnchor": 1,
                    "name": "gt:any_any",
                }
            }
        ],
        "relations": [{"root": root}],
    }
    return substrait.Plan.from_json(json.dumps(plan)).encode()


def scores():
    return pa.RecordBatch.from_pydict(
        {"id": [1, 2, 2, 3, 4], "score": [5, 9, 9, None, 8], "extra": [0] * 5},
        schema=pa.schema([
            pa.field("id", pa.int32(), nullable=False),
            pa.field("score", pa.int32()),
            pa.field("extra", pa.int32(), nullable=False),
        ]),
    )

def execute(wire, batch, registration_name='"scores"'):
    ctx = SessionContext()
    ctx.register_record_batches(registration_name, [[batch]])
    plan = substrait.Serde.deserialize_bytes(wire)
    logical = substrait.Consumer.from_substrait_plan(ctx, plan)
    return ctx.create_dataframe_from_logical_plan(logical)


def arrow_schema(fields):
    types = {"i32": pa.int32(), "i64": pa.int64()}
    return pa.schema([
        pa.field(f["name"], types[f["type"]], nullable=f["nullable"]) for f in fields
    ])


def verify_source(manifest, batch, name="scores"):
    source, = manifest["sources"]
    if source["name"] != name or batch.schema != arrow_schema(source["fields"]):
        raise ValueError("Registered batch does not match the export")


def structure(wire):
    # Compare independently with the hand-built plan before the logical
    # consumer can discard extension signatures or normalize expressions.
    actual = json.loads(substrait.Serde.deserialize_bytes(wire).to_json())
    expected = json.loads(substrait.Serde.deserialize_bytes(example_bytes()).to_json())
    expected["version"]["producer"] = "@effective-analytics/query"
    condition = expected["relations"][0]["root"]["input"]["project"]["input"]["filter"]["condition"]
    condition["scalarFunction"]["arguments"][1]["value"]["literal"]["nullable"] = True
    if actual != expected:
        raise ValueError("Unexpected Substrait structure or signature")


def must_reject(check, *args):
    try:
        check(*args)
    except ValueError:
        return
    raise AssertionError("Invalid fixture passed validation")


def tuples(frame):
    return [tuple(row.values()) for row in frame.to_pylist()]


def suite(directory):
    batch = scores()
    pairs = [(9, 2), (9, 2), (8, 4)]
    names = {"mixed": "Scores", "dotted": "scores.by.day", "quoted": 'Team "A"'}
    cases = {
        **dict.fromkeys(names, pairs),
        "literal": pairs,
        "report": pairs,
        "second": pairs[:2],
        "restricted": pairs[:2],
        "negative": pairs + [(5, 1)],
        "zero": pairs + [(5, 1)],
        "null": [],
        "combined": [(3,)],
        "summary": [(5, 4)],
        "groups": [(5, 1), (8, 1), (9, 2), (None, 1)],
        "ranked": [(9, 2), (5, 1), (8, 1)],
    }
    for name, expected in cases.items():
        wire = (directory / (name + ".bin")).read_bytes()
        manifest = json.loads((directory / (name + ".json")).read_text())
        verify_source(manifest, batch, names.get(name, "scores"))
        registration = manifest["sources"][0]["registrationName"]
        if name == "literal":
            structure(wire)
            must_reject(structure, wire.replace(b"gt:any_any", b"gt:i32_i32"))
            must_reject(verify_source, manifest, batch.select(["score", "id", "extra"]))
        frame = execute(wire, batch, registration)
        assert frame.schema() == arrow_schema(manifest["output"]), frame.schema()
        if name in ("groups", "ranked"):
            assert tuples(frame) == expected
        else:
            assert Counter(tuples(frame)) == Counter(expected)
        empty = execute(wire, batch.slice(0, 0), registration)
        assert tuples(empty) == ([(0, 0)] if name == "summary" else [(0,)] if name == "combined" else [])
        print("DataFusion", name, "passed")
        if name in ("report", "summary"):
            def provide(names, schema):
                assert names == ["scores"]
                return pa.Table.from_batches([batch])

            # Acero widens nullability, so only check names, types and data.
            table = acero.run_query(wire, table_provider=provide).read_all()
            assert table.schema.names == frame.schema().names
            assert table.schema.types == frame.schema().types
            assert Counter(tuples(table)) == Counter(expected)
            print("Acero", name, "row comparison passed")


if __name__ == "__main__":
    if len(sys.argv) > 2:
        raise SystemExit("usage: probe.py [trusted-local-plan.bin | fixture-directory]")
    path = Path(sys.argv[1]) if len(sys.argv) == 2 else None
    if path and path.is_dir():
        suite(path)
    else:
        frame = execute(path.read_bytes() if path else example_bytes(), scores())
        assert frame.schema() == pa.schema([
            pa.field("points", pa.int32()), pa.field("player", pa.int32(), nullable=False)
        ])
        assert Counter(tuples(frame)) == Counter({(9, 2): 2, (8, 4): 1})
        print("Schema and row counts match")
