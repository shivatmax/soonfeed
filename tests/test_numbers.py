import io
import json
import zipfile
from datetime import UTC, datetime, timedelta

import pytest

from soonfeed import numbers, posts
from soonfeed.cli import main
from soonfeed.posts import Invalid

NOW = datetime(2030, 3, 10, 12, 0, tzinfo=UTC)
LI = "https://www.linkedin.com/posts/alex_notes-activity-7300000000000000001-ab12"
XU = "https://x.com/alexbuilds/status/1900000000000000001"


def out(con, platform, text, url, age=timedelta(days=2)):
    return posts.import_published(con, platform, text, url, published_at=posts.iso(NOW - age), key=url)


@pytest.mark.parametrize("raw, want", [
    ("1,234", 1234), ("1.2K", 1200), ("12k", 12000), ("3M", 3_000_000), (" 45 ", 45), ("1,23,456", 123456), ("2,000,000", 2000000),
    ("12.0", 12), ("", None), ("-", None), (None, None), (7, 7),
])
def test_parse_number(raw, want):
    assert numbers.parse_number(raw) == want


@pytest.mark.parametrize("raw", ["1.234", "12,34", "-5", "4%", "about 10", "1.2345K", "1e9999", "1,2K"])
def test_parse_number_refuses_to_guess(raw):
    with pytest.raises(Invalid):
        numbers.parse_number(raw)


def test_add_once_history_and_refusals(con):
    pid = out(con, "linkedin", "hello there, this is Acorn", LI)
    at = posts.iso(NOW - timedelta(hours=1))
    assert numbers.add(con, pid, {"impressions": "1.2K", "comments": 3}, at, "typed", now=NOW)["added"]
    assert not numbers.add(con, pid, {"impressions": 1200, "comments": 3}, at, "typed", now=NOW)["added"]
    assert not numbers.add(con, pid, {"impressions": 1200, "comments": 3}, posts.iso(NOW), "typed", now=NOW)["added"]  # same day, same numbers
    assert numbers.add(con, pid, {"impressions": 1500, "comments": 3}, posts.iso(NOW), "typed", now=NOW)["added"]
    assert [r["impressions"] for r in numbers.history(con, pid)] == [1200, 1500]
    assert numbers.latest(con)[pid]["impressions"] == 1500
    for bad in ({}, {"likes": 1}, {"impressions": None}):
        with pytest.raises(Invalid):
            numbers.add(con, pid, bad, at, "typed", now=NOW)
    with pytest.raises(Invalid):
        numbers.add(con, pid, {"impressions": 1}, posts.iso(NOW + timedelta(days=1)), "typed", now=NOW)
    draft = posts.create(con, "x")
    with pytest.raises(Invalid):
        numbers.add(con, draft["id"], {"impressions": 1}, None, "typed", now=NOW)
    with pytest.raises(KeyError):
        numbers.add(con, 999, {"impressions": 1}, None, "typed", now=NOW)


def test_due(con):
    young = out(con, "x", "young post", XU, timedelta(hours=10))
    day = out(con, "x", "a day old", XU + "2", timedelta(hours=30))
    week = out(con, "x", "eight days", XU + "3", timedelta(days=8))
    old = out(con, "x", "very old", XU + "4", timedelta(days=60))
    got = {d["post_id"]: d["checkpoint"] for d in numbers.due(con, NOW)}
    assert got == {day: "24h", week: "7d"} and young not in got and old not in got
    numbers.add(con, day, {"impressions": 5}, posts.iso(NOW - timedelta(hours=6)), "typed", now=NOW)  # taken at exactly 24 h
    numbers.add(con, week, {"impressions": 5}, posts.iso(NOW - timedelta(days=7)), "typed", now=NOW)  # the 24 h one only
    got = {d["post_id"]: d["checkpoint"] for d in numbers.due(con, NOW)}
    assert got == {week: "7d"}


def test_medians(con):
    for i, n in enumerate((100, 300, 900)):
        pid = out(con, "linkedin", f"post number {i} about notes", f"{LI}{i}", timedelta(days=i + 2))
        numbers.add(con, pid, {"impressions": n}, posts.iso(NOW), "typed", now=NOW)
    assert numbers.medians(con) == {"linkedin": {"impressions": 300, "n": 3}, "x": {"impressions": None, "n": 0}}


def xlsx(sheets, extra=None):
    """A minimal real workbook: shared strings, inline numbers."""
    strings = []

    def cell(col, row, v):
        ref = f"{chr(65 + col)}{row}"
        if v is None:
            return ""
        if isinstance(v, str):
            strings.append(v)
            return f'<c r="{ref}" t="s"><v>{len(strings) - 1}</v></c>'
        return f'<c r="{ref}"><v>{v}</v></c>'
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    rns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        wb, rels = [], []
        for i, (name, rows) in enumerate(sheets.items(), 1):
            body = "".join(f'<row r="{r}">' + "".join(cell(c, r, v) for c, v in enumerate(vals)) + "</row>" for r, vals in enumerate(rows, 1))
            z.writestr(f"xl/worksheets/sheet{i}.xml", f'<worksheet xmlns="{ns}"><sheetData>{body}</sheetData></worksheet>')
            wb.append(f'<sheet name="{name}" sheetId="{i}" r:id="rId{i}"/>')
            rels.append(f'<Relationship Id="rId{i}" Type="x" Target="worksheets/sheet{i}.xml"/>')
        z.writestr("xl/workbook.xml", f'<workbook xmlns="{ns}" xmlns:r="{rns}"><sheets>{"".join(wb)}</sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels", f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{"".join(rels)}</Relationships>')
        z.writestr("xl/sharedStrings.xml", f'<sst xmlns="{ns}">' + "".join(f"<si><t>{s}</t></si>" for s in strings) + "</sst>")
        for name, data in (extra or {}).items():
            z.writestr(name, data)
    return buf.getvalue()


def test_import_matches_by_link_then_text_and_lists_the_rest(con):
    a = out(con, "linkedin", "I am building a notes app in the open.\n\nMore.", LI)
    b = out(con, "x", "Two keys from any app and you're writing. That's it.", XU)
    out(con, "x", "Same opening line for both of these posts, one", XU + "5")
    out(con, "x", "Same opening line for both of these posts, two", XU + "6")
    csv = ("Post URL,Post title,Impressions,Likes\n"
           "https://linkedin.com/posts/alex_notes-activity-7300000000000000001-zz?utm_source=x,,\"1,840\",41\n"
           ",Two keys from any app and you're…,1.2K,9\n"
           ",Same opening line for both of these posts,50,1\n"
           ",short,50,1\n"
           "https://x.com/someone/status/1900000000000000999,Something nobody here wrote at all,5,1\n").encode()
    pre = numbers.preview(con, csv, "export.csv")
    assert [(r["post_id"], r["how"]) for r in pre["rows"]] == [(a, "link"), (b, "text")]
    assert pre["rows"][0]["values"] == {"impressions": 1840, "reactions": 41}
    assert len(pre["unmatched"]) == 3 and "2 posts" in pre["unmatched"][0]["reason"]
    assert numbers.latest(con) == {}  # previewing writes nothing
    done = numbers.apply(con, csv, "export.csv", captured_at=posts.iso(NOW), now=NOW)
    assert (done["added"], done["already"]) == (2, 0)
    again = numbers.apply(con, csv, "export.csv", captured_at=posts.iso(NOW), now=NOW)
    assert (again["added"], again["already"]) == (0, 2)


def test_a_different_status_id_never_matches_by_text(con):
    out(con, "x", "Exactly the same words posted twice over", XU)
    csv = b"url,text,impressions\nhttps://x.com/a/status/1900000000000000777,Exactly the same words posted twice over,5\n"
    pre = numbers.preview(con, csv, "a.csv")
    assert not pre["rows"] and len(pre["unmatched"]) == 1


def test_manual_mapping_and_bad_cells(con):
    a = out(con, "x", "hello", XU)
    csv = f"where;seen;heart\n{XU};1,234;many\n".encode()
    pre = numbers.preview(con, csv, "a.csv", mapping={"link": [0], "impressions": 1, "reactions": 2})
    assert pre["rows"][0] == {"row": 2, "post_id": a, "title": "hello", "how": "link", "values": {"impressions": 1234}}
    assert "many" in pre["problems"][0]
    with pytest.raises(Invalid):
        numbers.preview(con, csv, "a.csv", mapping={"link": [9], "impressions": 1})
    with pytest.raises(Invalid):
        numbers.preview(con, csv, "a.csv", mapping={"impressions": 1})


def test_xlsx_side_by_side_tables_are_merged_by_link(con):
    a = out(con, "linkedin", "hello", LI)
    data = xlsx({"DISCOVERY": [["Overall Performance", "1 to 2"], ["Impressions", 10]],
                 "TOP POSTS": [["Top posts"], ["Post URL", "Comments", None, "Post URL", "Impressions"], [LI, 4, None, LI, 1840]]})
    pre = numbers.preview(con, data, "export.xlsx")
    assert pre["sheet"] == "TOP POSTS" and pre["sheets"] == ["DISCOVERY", "TOP POSTS"]
    assert pre["rows"] == [{"row": 3, "post_id": a, "title": "hello", "how": "link", "values": {"comments": 4, "impressions": 1840}}]


@pytest.mark.parametrize("data, name, word", [
    (xlsx({"a": [["url"]]}, {"xl/sharedStrings.xml": '<!DOCTYPE x [<!ENTITY a "aaaa">]><sst>&a;</sst>'}), "a.xlsx", "DOCTYPE"),
    (xlsx({"a": [["url"]]}, {"xl/sharedStrings.xml": '<!DOCTYPE x><sst/>'.encode("utf-16")}), "a.xlsx", "encoding"),
    (xlsx({"a": [["url"]]}, {"xl/big.bin": b"0" * (60 * 1024 * 1024)}), "a.xlsx", "large"),
    (b"not a zip", "a.xlsx", "spreadsheet"),
    (b"\xff\xfe\x00garbage\x00", "a.csv", None),
    (b"x" * (6 * 1024 * 1024), "a.csv", "large"),
    (b"a,b\n1,2\n", "a.pdf", "CSV"),
    (b"a\n1\n", "a.csv", "column"),
])
def test_refused_files(con, data, name, word):
    with pytest.raises(Invalid, match=word):
        numbers.preview(con, data, name)


def test_too_many_entries_refused(con):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for i in range(600):
            z.writestr(f"x{i}", "")
    with pytest.raises(Invalid, match="large"):
        numbers.preview(con, buf.getvalue(), "a.xlsx")


def test_routes_and_command(client, con, tmp_path, capsys):
    pid = posts.import_published(con, "x", "hello world", XU, published_at=posts.iso(datetime.now(UTC) - timedelta(days=2)), key="k")
    r = client.post(f"/api/p/acorn/posts/{pid}/numbers", json={"values": {"impressions": "1.5K"}})
    assert r.status_code == 201 and r.json()["reading"]["impressions"] == 1500
    assert client.get(f"/api/p/acorn/posts/{pid}/numbers").json()["latest"]["impressions"] == 1500
    assert client.post(f"/api/p/acorn/posts/{pid}/numbers", json={"values": {"impressions": "lots"}}).status_code == 422
    assert client.get("/api/p/acorn/numbers/due").status_code == 200
    f = {"file": ("n.csv", f"url,impressions\n{XU},2000\n".encode())}
    pre = client.post("/api/p/acorn/numbers/import", files=f, data={"mapping": json.dumps({"link": [0], "impressions": 1})}).json()
    assert pre["rows"][0]["post_id"] == pid and "added" not in pre
    assert client.post("/api/p/acorn/numbers/import?apply=true", files=f).json()["added"] == 1
    assert client.post("/api/p/acorn/numbers/import", files=f, data={"mapping": "[1"}).status_code == 422
    assert main(["numbers", "add", "acorn", str(pid), "comments=4"]) == 0
    assert main(["numbers", "due", "acorn"]) == 0
    path = tmp_path / "n.csv"
    path.write_bytes(f["file"][1])
    assert main(["numbers", "import", "acorn", str(path)]) == 0
    assert '"post_id"' in capsys.readouterr().out
