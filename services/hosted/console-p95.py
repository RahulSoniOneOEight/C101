#!/usr/bin/env python3
"""Per-route latency report for the ops host from the structured nginx access log.

Usage (on the production host):

    docker logs --since 24h bazarbee-production-proxy-1 2>&1 | python3 console-p95.py
    docker logs --since 24h bazarbee-production-proxy-1 2>&1 | python3 console-p95.py --host ops.gobazarbee.com

Prints p50/p95/max/avg request_time per method + normalised route, slowest first, so
a new slow route is visible without digging through raw JSON lines.
"""
import collections
import json
import re
import sys

HOST = "ops.gobazarbee.com"
if "--host" in sys.argv:
    HOST = sys.argv[sys.argv.index("--host") + 1]


def normalise(uri: str) -> str:
    uri = uri.split("?")[0]
    uri = re.sub(r"/(og|order|ord|prod|sel|inv|batch|user|ops|offer)_[A-Za-z0-9]+", "/:id", uri)
    uri = re.sub(r"/[0-9a-f]{8,}", "/:id", uri)
    uri = re.sub(r"/\d{4,}", "/:n", uri)
    return uri


def main() -> int:
    rows = []
    for line in sys.stdin:
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if entry.get("host") != HOST or "request_time" not in entry:
            continue
        rows.append(entry)

    if not rows:
        print("no requests for host", HOST)
        return 0

    groups = collections.defaultdict(list)
    for entry in rows:
        groups[(entry.get("method", "?"), normalise(entry.get("uri", "")))].append(
            float(entry.get("request_time") or 0)
        )

    lines = []
    for (method, route), values in groups.items():
        if len(values) < 3:
            continue
        ordered = sorted(values)
        p50 = ordered[len(ordered) // 2]
        p95 = ordered[max(0, int(len(ordered) * 0.95) - 1)]
        lines.append((p95, sum(values) / len(values), max(values), len(values), method, route, p50))

    print("host=%s requests=%d routes(n>=3)=%d" % (HOST, len(rows), len(lines)))
    print("%8s %8s %8s %8s %5s  %s" % ("p50", "p95", "avg", "max", "n", "method route"))
    for p95, avg, mx, n, method, route, p50 in sorted(lines, reverse=True)[:25]:
        print("%7.2fs %7.2fs %7.2fs %7.2fs %5d  %s %s" % (p50, p95, avg, mx, n, method, route))
    return 0


if __name__ == "__main__":
    sys.exit(main())
