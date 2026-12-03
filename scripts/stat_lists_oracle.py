"""Reference spreadsheet layout, stable key order and decimal text preservation."""
import csv
import io
from copy import deepcopy
from decimal import Decimal


def sheet_csv(lists):
    stream = io.StringIO(newline="")
    writer = csv.writer(stream)
    writer.writerow([f"List {i}: {l['name']}" for i, l in enumerate(lists, 1)])
    for row in zip(*(l["values"] for l in lists)):
        writer.writerow(row)
    for i, l in enumerate(lists, 1):
        for j, color in enumerate(l["colors"], 1):
            if color:
                writer.writerow(["#PCT-color", i, j, color])
    return stream.getvalue()


def add_lists(add, cases):
    for file in range(1, 7):
        lists = []
        for col in range(26):
            # Every sixth column is a key. Duplicates exercise stable sorting.
            vals = ["1.000000000000000000000000000000002", "1", "1", "3"] if col % 6 == 0 else [
                str(file * 1000 + col * 10 + i) for i in range(4)]
            lists.append(dict(name=f'F{file},"{col+1}', values=vals, colors=[0, 1, 2, 3]))
        def case(suffix, req, checks):
            add(f"stats-file-{file}-{suffix}", f"File {file} · {suffix}", "stats.lists", req, checks)
            cases[-1]["file"] = file
            cases[-1]["uiCsv"] = sheet_csv(lists)
        case("import", dict(action="import", csv=sheet_csv(lists)), {"lists":deepcopy(lists)})
        for key in range(0, 26, 6):
            ids = list(range(key+1, min(key+7, 27)))
            descending = key % 12 == 6
            req = dict(action="sort", lists=deepcopy(lists), ids=ids, descending=descending)
            order = sorted(range(4), key=lambda i: Decimal(lists[key]["values"][i]), reverse=descending)
            for col in ids:
                for field in ("values", "colors"):
                    prev = lists[col-1][field]
                    lists[col-1][field] = [prev[i] for i in order]
            case("sort-" + str(key+1), req, {"lists":deepcopy(lists)})
        case("export", dict(action="export", lists=lists), {"csv":sheet_csv(lists)})
