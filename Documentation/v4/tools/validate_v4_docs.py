#!/usr/bin/env python3
# Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0.
"""Structural checks for the v4 guide, help and Trust Center drafts.

Checks: JSON schemas (when the jsonschema package is installed), every string
key exists, placeholders match between text and values, help and guide links
resolve, desktop-only content is marked consistently (pages and search terms),
every guide step can be replayed (a command or a uiAction), commands that draft
or write name the guide's own sample project, work-package dependencies cover
every command used, each "why" note names what it rests on, the command-to-help
map covers every command (A4-039, A4-052), LOCALE_KEYS.csv matches the English
catalog, translated catalogs keep key and placeholder parity (A4-041), wording
stays honest (no certification or approval claims), no third-party calculator
or maths-software brand names, Markdown links and anchors resolve, and every
file is UTF-8 without BOM, bidi controls or zero-width characters, with LF line
endings.

Run: python3 -I Documentation/v4/tools/validate_v4_docs.py [--registry PATH] [--release]
--registry points at the command registry JSON (the rev02 proposal today, the
V4-01 registry once it lands). Without it, the map is checked against the
commands the guides and help pages use, and work-package checks are skipped.
--release also fails while any locale in LOCALE_KEYS.csv is still "todo" or a
locale catalog is missing (A4-041); without it, missing translations are listed
as pending, not failures.
"""
import argparse
import codecs
import csv
import json
import re
from collections import Counter
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCALES = ["en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"]
PH = re.compile(r"\{\{([A-Za-z0-9_]+)\}\}")
FAILS = []


def fail(msg):
    FAILS.append(msg)


def load(rel):
    return json.loads((ROOT / rel).read_text(encoding="utf-8"))


ap = argparse.ArgumentParser()
ap.add_argument("--registry")
ap.add_argument("--release", action="store_true")
args = ap.parse_args()
reg = json.loads(Path(args.registry).read_text(encoding="utf-8")) if args.registry else None
REG = {c["id"]: c for c in reg["commands"]} if reg else {}

recipes = load("guides/recipes.v1.json")
pages = load("help/help-pages.v1.json")
cmap = load("help/command-help-map.json")
syn = load("help/synonyms.en.json")
en = load("i18n/strings.en.json")

# ---- schemas ----
try:
    import jsonschema
    for doc, schema in [("guides/recipes.v1.json", "schemas/guide-recipes.schema.json"),
                        ("help/help-pages.v1.json", "schemas/help-pages.schema.json")]:
        v = jsonschema.Draft202012Validator(load(schema))
        for err in v.iter_errors(load(doc)):
            fail("%s: schema: %s at %s" % (doc, err.message, "/".join(map(str, err.absolute_path))))
    schema_note = "schemas checked"
except ImportError:
    schema_note = "schemas skipped (jsonschema not installed)"

help_ids = [p["helpId"] for p in pages["pages"]]
if len(set(help_ids)) != len(help_ids):
    fail("duplicate helpId")
help_set = set(help_ids)
guide_ids = [r["id"] for r in recipes["recipes"]]
if len(set(guide_ids)) != len(guide_ids):
    fail("duplicate guide id")

used_keys = set()


def need_key(k, where):
    used_keys.add(k)
    if k not in en:
        fail("%s: missing string %s" % (where, k))


def need_placeholders(key, values, where):
    names = set(PH.findall(en.get(key, "")))
    missing = names - set(values)
    if missing:
        fail("%s: %s uses {{%s}} with no value" % (where, key, ", ".join(sorted(missing))))
    return names


STD_IDS = {row["id"] for row in csv.DictReader((ROOT / "trust/STANDARDS_REGISTER.csv").read_text(encoding="utf-8").splitlines())}
DECISIONS = {"D-001", "D-002"}  # owner decisions recorded in the project's DECISIONS.md
PLATFORMS_ALL = ["desktop", "phone", "tablet", "web"]
pages_by_id = {p["helpId"]: p for p in pages["pages"]}

# ---- guides ----
for r in recipes["recipes"]:
    w = r["id"]
    for k in [r["titleKey"], r["summaryKey"]] + r["learnKeys"]:
        need_key(k, w)
        need_placeholders(k, {}, w)
    for p in r["prerequisites"]:
        if p not in guide_ids:
            fail("%s: unknown prerequisite %s" % (w, p))
    if r["desktopOnly"] != (r["platforms"] == ["desktop"]):
        fail("%s: desktopOnly and platforms disagree" % w)
    if r["sampleProject"]["kind"] not in ("guide_scratch", "guide_demo"):
        fail("%s: guides must run in a guide-only sample project" % w)
    if REG and "V4-07" not in r["dependsOnWorkPackages"]:
        fail("%s: every guide depends on V4-07 (guide runner)" % w)
    if r["steps"] and r["steps"][-1].get("uiAction", {}).get("kind") != "finish":
        fail("%s: the last step must be a finish step" % w)
    if r["steps"] and not any(e["field"] == "userHistoryEntriesAdded" and e.get("equals") == 0 for e in r["steps"][-1]["expect"]):
        fail("%s: the finish step must check that no user history entry was added" % w)
    step_ids = [s["id"] for s in r["steps"]]
    if step_ids != ["s%d" % (i + 1) for i in range(len(step_ids))]:
        fail("%s: step ids must be s1..sN in order" % w)
    for st in r["steps"]:
        sw = "%s/%s" % (w, st["id"])
        vals = st.get("values", {})
        used = set()
        for k in (st["textKey"], st["altTextKey"]):
            need_key(k, sw)
            used |= need_placeholders(k, vals, sw)
        unused = set(vals) - used
        if unused:
            fail("%s: values not used by its text: %s" % (sw, ", ".join(sorted(unused))))
        if st.get("helpId") and st["helpId"] not in help_set:
            fail("%s: unknown helpId %s" % (sw, st["helpId"]))
        if not st["commands"] and "uiAction" not in st:
            fail("%s: step has neither a command nor a uiAction, so demo playback cannot replay it" % sw)
        for c in st["commands"]:
            if not c.get("provisional"):
                fail("%s: command %s must be marked provisional until V4-01 lands" % (sw, c["id"]))
            rc = REG.get(c["id"])
            if rc and rc["effect"] in ("draft", "write") and c.get("args", {}).get("project") != r["sampleProject"]["kind"]:
                fail("%s: %s changes a project, so it must name the guide's sample project (%s)" % (sw, c["id"], r["sampleProject"]["kind"]))
            if rc and rc["workPackage"] not in r["dependsOnWorkPackages"]:
                fail("%s: %s needs %s, which the guide does not list in dependsOnWorkPackages" % (sw, c["id"], rc["workPackage"]))
            if REG and not rc:
                fail("%s: %s is not in the registry" % (sw, c["id"]))
        for e in st["expect"]:
            if "unchangedFrom" in e and e["unchangedFrom"] not in step_ids:
                fail("%s: unchangedFrom points to missing step" % sw)
        alt = en.get(st["altTextKey"], "")
        if re.search(r"\b(click|hover|drag|tap|swipe|pinch|red|green|blue|yellow|orange|colou?r)\w*", alt, re.I):
            fail("%s: alt text should not depend on pointer actions or colour" % sw)
        txt = en.get(st["textKey"], "")
        if re.search(r"\bdrag", txt, re.I) and not re.search(r"\b(type|enter|arrow keys)\b", txt, re.I):
            fail("%s: a drag needs a typed or keyboard alternative in the same step (WCAG 2.2 SC 2.5.7)" % sw)
        for e in st["expect"]:
            if "approxEquals" in e and not ("relTol" in e or "absTol" in e):
                fail("%s: approxEquals on %s needs relTol or absTol" % (sw, e["field"]))

# ---- help pages ----
for k in pages["headingKeys"].values():
    need_key(k, "headingKeys")
for p in pages["pages"]:
    w = p["helpId"]
    vals = p.get("values", {})
    used = set()
    need_key(p["titleKey"], w)
    for sec, k in p["sections"].items():
        need_key(k, w)
        used |= need_placeholders(k, vals, w)
    if set(vals) - used:
        fail("%s: values not used: %s" % (w, ", ".join(sorted(set(vals) - used))))
    for rel in p["relatedHelpIds"]:
        if rel not in help_set:
            fail("%s: unknown related page %s" % (w, rel))
        if rel == w:
            fail("%s: relates to itself" % w)
    if p["desktopOnly"] != (p["platforms"] == ["desktop"]):
        fail("%s: desktopOnly and platforms disagree" % w)
    if "why" not in p["sections"]:
        fail("%s: missing the 'why it works this way' section" % w)
    basis = p.get("whyBasis", [])
    if not basis:
        fail("%s: whyBasis must name what the why note rests on" % w)
    why_text = en.get(p["sections"].get("why", ""), "")
    for b in basis:
        if b.startswith("STD-") and b not in STD_IDS:
            fail("%s: whyBasis %s is not in STANDARDS_REGISTER.csv" % (w, b))
        if b.startswith("D-") and b not in DECISIONS:
            fail("%s: whyBasis %s is not a recorded owner decision" % (w, b))
        if b == "PCT-DESIGN" and not re.search(r"\bdesign (choice|rule)", why_text):
            fail("%s: a PCT design basis must say so in the why note" % w)
        if b.startswith("D-") and b not in why_text:
            fail("%s: the why note should name decision %s" % (w, b))
    if p["status"] == "upcoming_v4":
        if not p.get("dependsOnWorkPackages"):
            fail("%s: an upcoming page must list dependsOnWorkPackages" % w)
        for c in p["commandIds"]:
            if c in REG and REG[c]["workPackage"] not in p.get("dependsOnWorkPackages", []):
                fail("%s: %s needs %s, which the page does not list" % (w, c, REG[c]["workPackage"]))

# ---- synonyms ----
for e in syn["entries"]:
    for h in e["helpIds"]:
        if h not in help_set:
            fail("synonym %r: unknown page %s" % (e["term"], h))
    if "noteKey" in e:
        need_key(e["noteKey"], "synonym " + e["term"])
    plats = sorted({pl for h in e["helpIds"] if h in pages_by_id for pl in pages_by_id[h]["platforms"]})
    if plats != PLATFORMS_ALL and sorted(e.get("platforms", PLATFORMS_ALL)) != plats:
        fail("synonym %r: its pages exist only on %s, so the entry must say platforms %s" % (e["term"], plats, plats))
terms = [e["term"].lower() for e in syn["entries"]]
if len(set(terms)) != len(terms):
    fail("duplicate synonym term")

# ---- command map (A4-039, A4-052) ----
mapped = set(cmap["commands"])
excluded = {x["id"] for x in cmap.get("exclusions", [])}
for x in cmap.get("exclusions", []):
    if not x.get("reason"):
        fail("exclusion %s needs a reason" % x.get("id"))
for cid, m in cmap["commands"].items():
    for h in m["helpIds"] + [m["primaryHelpId"]]:
        if h not in help_set:
            fail("command %s: unknown help page %s" % (cid, h))
used_cmds = {c["id"] for r in recipes["recipes"] for st in r["steps"] for c in st["commands"]}
used_cmds |= {c for p in pages["pages"] for c in p["commandIds"]}
if reg:
    reg_ids = set(REG)
    for cid in sorted(reg_ids - mapped - excluded):
        fail("registry command %s has no help mapping or exclusion" % cid)
    for cid in sorted(mapped - reg_ids):
        fail("map entry %s is not in the registry (stale)" % cid)
    for cid in sorted(used_cmds - reg_ids):
        fail("guide or page uses %s, which is not in the registry" % cid)
    reg_note = "registry %s commands" % len(reg_ids)
else:
    reg_note = "no registry given"
for cid in sorted(used_cmds - mapped - excluded):
    fail("command %s is used but has no help mapping" % cid)

# ---- strings: unused and locale parity ----
for k in sorted(set(en) - used_keys):
    if not (k.startswith("v4guide.shell.") or k.startswith("v4guide.mode.") or k.startswith("v4guide.firstRun.")
            or k.startswith("v4trust.") or k.startswith("v4help.search.") or k.startswith("v4help.status.")):
        fail("string %s is not used by any guide, page or synonym" % k)
rows = list(csv.DictReader((ROOT / "i18n/LOCALE_KEYS.csv").read_text(encoding="utf-8").splitlines()))
csv_keys = {r_["key"]: r_ for r_ in rows if not r_["key"].startswith("doc:")}
for k in sorted(set(en) - set(csv_keys)):
    fail("LOCALE_KEYS.csv: missing key %s" % k)
for k in sorted(set(csv_keys) - set(en)):
    fail("LOCALE_KEYS.csv: key %s is not in strings.en.json" % k)
for k in set(en) & set(csv_keys):
    if csv_keys[k]["en"] != en[k]:
        fail("LOCALE_KEYS.csv: English text differs for %s" % k)
    if sorted(x for x in csv_keys[k]["placeholders"].split() if x) != sorted(set(PH.findall(en[k]))):
        fail("LOCALE_KEYS.csv: placeholder list differs for %s" % k)
# Numbers and fixed tokens that every translation keeps exactly as in English.
# Every English number must appear; a translation may add a small whole number (0 to 10)
# where its language writes it as a digit. Comma-decimal locales may write 0,1 for 0.1,
# matching web/src/locale-number.js. HOME is a translated key label (sci.home), so it is not kept.
COMMA_DECIMAL = {"de", "fr", "es", "it", "pt-BR", "ru", "tr"}
NUM = re.compile(r"\d+(?:\.\d+)?")
KEEP = re.compile(r"\b(?:STD-\d{2}|D-\d{3}|A4-\d{3}|SA3-\d{2}|V4-\d{2}|IEEE 754-2019|JCGM \d+|ISO \d+(?:-\d+)?|IEC \d+(?:-\d+)?|NIST SP \d+|WCAG 2\.2|CODATA|IUPAC|CIAAW|OWASP|DLMF|PCT|Ctrl\+K|EXE|SHIFT|FORMAT|G-Solv|RREF)\b")
pending = []
for loc in LOCALES[1:]:
    todo = sum(1 for r_ in rows if r_.get(loc) != "done")
    if todo:
        pending.append("%s:%d" % (loc, todo))
        if args.release:
            fail("A4-041: locale %s has %d item(s) not done in LOCALE_KEYS.csv" % (loc, todo))
present = []
for loc in LOCALES[1:]:
    path = ROOT / ("i18n/strings.%s.json" % loc)
    if not path.exists():
        if args.release:
            fail("A4-041: missing catalog i18n/strings.%s.json" % loc)
        continue
    present.append(loc)
    tr = json.loads(path.read_text(encoding="utf-8"))
    for k in sorted(set(en) - set(tr)):
        fail("%s: missing key %s" % (loc, k))
    for k in sorted(set(tr) - set(en)):
        fail("%s: extra key %s" % (loc, k))
    for k in set(en) & set(tr):
        if sorted(PH.findall(en[k])) != sorted(PH.findall(tr[k])):
            fail("%s: placeholders differ in %s" % (loc, k))
        if not tr[k].strip():
            fail("%s: empty text for %s" % (loc, k))
        tr_text = re.sub(r"(\d),(\d)", r"\1.\2", tr[k]) if loc in COMMA_DECIMAL else tr[k]
        missing = Counter(NUM.findall(en[k])) - Counter(NUM.findall(tr_text))
        extra = Counter(NUM.findall(tr_text)) - Counter(NUM.findall(en[k]))
        if missing or any(not (x.isdigit() and int(x) <= 10) for x in extra):
            fail("%s: numbers differ from English in %s (missing %s, added %s)" % (loc, k, sorted(missing), sorted(extra)))
        for tok in KEEP.findall(en[k]):
            if tok not in tr[k]:
                fail("%s: %s must keep %r unchanged" % (loc, k, tok))
        if loc != "ar" and re.search("[\u0600-\u06ff]", tr[k]):
            fail("%s: Arabic script in %s" % (loc, k))
        if re.search("[\u0660-\u0669\u06f0-\u06f9]", tr[k]):
            fail("%s: %s uses Arabic-Indic digits; store ASCII digits, the app formats them" % (loc, k))
    syn_path = ROOT / ("help/synonyms.%s.json" % loc)
    if syn_path.exists():
        sl = json.loads(syn_path.read_text(encoding="utf-8"))
        if sl.get("locale") != loc or sl.get("schemaVersion") != syn["schemaVersion"]:
            fail("%s: synonyms file has the wrong locale or schema version" % loc)
        seen = set()
        for e in sl.get("entries", []):
            t = e.get("term", "").strip().lower()
            if not t or t in seen:
                fail("%s: synonym term empty or repeated: %r" % (loc, t))
            seen.add(t)
            for h in e.get("helpIds", []):
                if h not in help_set:
                    fail("%s: synonym %r: unknown page %s" % (loc, t, h))
            if not e.get("helpIds"):
                fail("%s: synonym %r has no page" % (loc, t))
            if "noteKey" in e:
                need_key(e["noteKey"], "%s synonym %s" % (loc, t))
            plats = sorted({pl for h in e.get("helpIds", []) if h in pages_by_id for pl in pages_by_id[h]["platforms"]})
            if plats != PLATFORMS_ALL and sorted(e.get("platforms", PLATFORMS_ALL)) != plats:
                fail("%s: synonym %r must say platforms %s" % (loc, t, plats))

# ---- honest wording and brand names in every file ----
CLAIM = re.compile(r"\b(certif\w*|complian\w*|compl(y|ies)|conform\w*|endorse\w*|accredit\w*|guarantee\w*|verified|validated|approve[ds]?|proven|meets)\b", re.I)
NEG = re.compile(r"\b(not|no|none|never|cannot|can't|isn't|aren't|doesn't|does not|without|nor"
                 r"|não|nem|nunca|sem|non|ne|pas|jamais|sans|ni|nicht|keine?[mnrs]?|nie|niemals|ohne|weder"
                 r"|değil|yok|hiçbir|asla)\b", re.I)
# Brand names are stored rot13-encoded so this file does not contain them itself.
BRANDS = [codecs.decode(b, "rot13") for b in (
    "pnfvb", "pynffjvm", "sk-pt100", "sk-pt50", "gv-84", "gv-83", "gv-afcver", "grknf vafgehzragf", "uc cevzr",
    "uc 50t", "uc-12p", "ahzjbexf", "funec ry-", "qrfzbf", "trbtroen", "jbysenz", "zngurzngvpn", "zngyno", "zncyrfbsg")]
INVISIBLE = re.compile("[\u200b\u200c\u200d\u2060\ufeff\u202a-\u202e\u2066-\u2069]")
MDLINK = re.compile(r"\]\(([^)\s]+)\)")


def slug(heading):
    s_ = heading.strip().lower()
    s_ = re.sub(r"[^\w\- ]", "", s_)
    return s_.replace(" ", "-")


def anchors(md_path):
    return {slug(m.group(1)) for m in re.finditer(r"^#+\s+(.+)$", md_path.read_text(encoding="utf-8"), re.M)}


APPROVE_CTX = re.compile(r"\b(plans?|assistant|agent|change[sd]?|drafts?|steps?|preview)\b", re.I)


def claim_ok(sentence):
    """A claim word is allowed only when it is not a claim about PCT.

    Allowed: a bare term; a question; a word quoted as a word (in *italics* or quotes);
    a negation earlier in the sentence or within four words after it; and
    "approve" when the user approves an assistant's plan or change.
    """
    if CLAIM.fullmatch(sentence.strip(" *")):
        return True  # a bare term, such as a table row label
    for m in CLAIM.finditer(sentence):
        pre, post = sentence[:m.start()], sentence[m.end():]
        if re.match(r"[^.!]*\?", post):
            continue  # asked as a question
        if pre.endswith(("*", '"', "“")) and post.startswith(("*", '"', "”")):
            continue
        if NEG.search(pre) or NEG.search(" ".join(post.split()[:4])):
            continue
        if m.group(0).lower().startswith("approve") and APPROVE_CTX.search(sentence):
            continue
        return False
    return True


SELF = {Path(__file__).resolve()}
for path in sorted(ROOT.rglob("*")):
    if not path.is_file() or path.resolve() in SELF:
        continue
    raw = path.read_bytes()
    rel = path.relative_to(ROOT)
    if raw.startswith(codecs.BOM_UTF8):
        fail("%s: has a byte-order mark" % rel)
    if b"\r" in raw:
        fail("%s: has CR line endings" % rel)
    if raw and not raw.endswith(b"\n"):
        fail("%s: no final newline" % rel)
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        fail("%s: not UTF-8" % rel)
        continue
    low = text.lower()
    for b in BRANDS:
        if re.search(r"(?<![a-z0-9])" + re.escape(b) + r"(?![a-z0-9])", low):
            fail("%s: contains a third-party calculator or maths-software brand name" % rel)
    if INVISIBLE.search(text):
        fail("%s: contains a bidi control or zero-width character" % rel)
    if path.suffix == ".md":
        for target in MDLINK.findall(text):
            if re.match(r"[a-z]+:", target):
                continue
            file_part, _, frag = target.partition("#")
            dest = (path.parent / file_part).resolve() if file_part else path
            if not dest.exists():
                fail("%s: link target %s does not exist" % (rel, file_part))
            elif frag and dest.suffix == ".md" and frag not in anchors(dest):
                fail("%s: anchor #%s not found in %s" % (rel, frag, file_part or rel))
    if path.suffix in (".py",) or path.name.startswith("synonyms."):
        continue  # synonym notes are checked through the string catalog
    units = []
    for line in text.split("\n"):
        parts = line.split("|") if line.lstrip().startswith("|") else [line]
        for part in parts:
            units += re.split(r"(?<=[.!?])\s+", part)
    for sentence in units:
        sentence = sentence.replace("Exact Verified Commands", "")  # handoff field label
        if "Copyright" not in sentence and not claim_ok(sentence):
            fail("%s: possible certification, approval or guarantee claim: %s" % (rel, sentence.strip()[:120]))

if FAILS:
    print("validate_v4_docs: %d problem(s)" % len(FAILS))
    for f in FAILS:
        print("  -", f)
    sys.exit(1)
print("validate_v4_docs: ok (%d guides, %d help pages, %d synonyms, %d mapped commands, %d strings, locales %s; %s; %s; translations pending %s)"
      % (len(guide_ids), len(help_ids), len(syn["entries"]), len(mapped), len(en),
         ",".join(["en"] + present), schema_note, reg_note, ",".join(pending) or "none"))
