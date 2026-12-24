import csv, json, os

ROOT = r"D:\_ai_temp\kelde-931"
INV = os.path.join(ROOT, "evidence", "legacy-library-inventory.csv")
MAN = os.path.join(ROOT, "evidence", "legacy-library-backup-manifest.json")
out = {}
ext_stats = {}
rows = 0; indexed = 0; unindexed = 0; bytes_indexed = 0; bytes_unindexed = 0
with open(INV, encoding="utf-8-sig", newline="") as f:
    for r in csv.DictReader(f):
        rows += 1
        ext = r["extension"] or "(none)"
        size = int(r["size_bytes"])
        e = ext_stats.setdefault(ext, {"count": 0, "bytes": 0})
        e["count"] += 1; e["bytes"] += size
        if r["indexed_in_old_db"] == "yes":
            indexed += 1; bytes_indexed += size
        else:
            unindexed += 1; bytes_unindexed += size
out["inventoryRows"] = rows
out["indexedFiles"] = indexed; out["indexedBytes"] = bytes_indexed
out["unindexedFiles"] = unindexed; out["unindexedBytes"] = bytes_unindexed
top = sorted(ext_stats.items(), key=lambda kv: (-kv[1]["count"], kv[0]))
out["extensionKinds"] = len(top)
out["extensionDistributionTop20"] = [{"extension": k, "count": v["count"], "bytes": v["bytes"]} for k, v in top[:20]]

# junction target read-only stat count (external Autodesk shared folder; not included in backup by policy)
target = r"C:\Users\Public\Documents\Autodesk\Inventor 2018\Templates"
if os.path.isdir(target):
    files = 0; dirs = 0; total = 0
    for base, ds, fs in os.walk(target, followlinks=False):
        dirs += len(ds)
        for fn in fs:
            files += 1
            try: total += os.path.getsize(os.path.join(base, fn))
            except OSError: pass
    out["junctionTargetStat"] = {"path": target, "exists": True, "files": files, "dirs": dirs, "bytes": total}
else:
    out["junctionTargetStat"] = {"path": target, "exists": False}

man = json.load(open(MAN, encoding="utf-8"))
out["duplicateContentGroups"] = len(man.get("duplicateContentGroups", []))
out["duplicateExtraFilesInTop200Groups"] = sum(len(g) - 1 for g in man.get("duplicateContentGroups", []))
out["summary"] = man["summary"]
json.dump(out, open(os.path.join(ROOT, "evidence", "stage931-legacy-summary.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print(json.dumps(out, ensure_ascii=False, indent=2))