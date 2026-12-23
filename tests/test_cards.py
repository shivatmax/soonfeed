import base64
import io

import pytest
from PIL import Image

from soonfeed import library
from soonfeed.commands import media
from soonfeed.posts import Invalid
from soonfeed.video import cards, chrome, page

needs_browser = pytest.mark.skipif(not chrome.find(), reason="needs Chrome")


@pytest.fixture
def shot(con, tmp_path):
    im = Image.new("RGB", (800, 500), (250, 250, 250))
    im.paste((200, 30, 30), (400, 0, 800, 250))  # the top right quarter is red
    im.save(tmp_path / "s.png")
    return library.add(con, tmp_path / "s.png")["id"]


def screenshot(shot, **more):
    return {"template": "screenshot", "fields": {"title": "Search", "image_id": shot} | more}


def test_a_screenshot_card_takes_a_part_a_frame_and_a_detail(con, shot):
    got = cards.validate(con, screenshot(shot, focus="0.5,0,0.5,0.5", detail=[0.5, 0, 0.25, 0.25], frame="phone"))["fields"]
    assert got["focus"] == [0.5, 0, 0.5, 0.5] and got["frame"] == "phone"
    assert cards.validate(con, screenshot(shot))["fields"]["frame"] == "browser"
    assert media.card_input("screenshot", ["focus=0,0,1,0.5", "frame=plain", "title=a", f"image_id={shot}"], [], "light")["fields"]["focus"] == "0,0,1,0.5"


@pytest.mark.parametrize("bad", [{"focus": "0,0,2,1"}, {"focus": [0, 0, 0.01, 1]}, {"focus": [0, 0, 1]}, {"focus": "a,b,c,d"}, {"focus": 5},
                                 {"detail": [True, 0, 1, 1]}, {"frame": "tilted"}, {"focus": [0, 0, 0.5, 0.5], "detail": [0.5, 0.5, 0.2, 0.2]}])
def test_bad_parts_are_refused(con, shot, bad):
    with pytest.raises(Invalid):
        cards.validate(con, screenshot(shot, **bad))


def pictures(html):
    return [Image.open(io.BytesIO(base64.b64decode(chunk.split('"')[0]))) for chunk in html.split('<img src="data:image/jpeg;base64,')[1:]]


def test_the_part_is_cut_out_and_nothing_else_is_changed(con, shot):
    card = cards.validate(con, screenshot(shot, focus=[0.5, 0, 0.5, 0.5], detail=[0.5, 0, 0.25, 0.25]))
    whole, detail = pictures(cards.html_for(con, card, "1x1"))
    assert whole.size == (400, 250) and detail.size == (200, 125)
    r, g, _ = whole.convert("RGB").getpixel((200, 100))
    assert r > 180 and g < 60
    assert 'class="pic"' in cards.html_for(con, card, "1x1")


def test_the_cover_of_a_carousel_has_its_number(con):
    card = cards.validate(con, {"template": "carousel", "fields": {"title": "Cover", "pages": [{"heading": "One"}]}})
    first, second = cards.pages(card, con.ws.settings, {})
    assert "1 / 2" in first and "2 / 2" in second


def test_notes_say_what_to_do_and_only_unreadable_stops():
    notes = cards.review([{"page": 2, "kind": "size", "value": 24}, {"page": 1, "kind": "contrast", "value": 2.5}, {"page": 1, "kind": "overlap"},
                          {"page": 1, "kind": "edge"}, {"page": 1, "kind": "empty"}], "4x5", True)
    assert len(notes) == 5 and notes[0].startswith("4:5, page 2: small text (24 px)")
    assert cards.review([{"page": 1, "kind": "size", "value": 40}], "1x1", False) == []
    for bad in ({"kind": "size", "value": 12}, {"kind": "contrast", "value": 1.1}):
        with pytest.raises(Invalid):
            cards.review([{"page": 1} | bad], "1x1", False)


@needs_browser
def test_the_page_is_measured():
    body = ('<section class="page"><div class="inner"><div class="main">'
            '<p data-text style="font-size:12px">tiny</p><p data-text style="color:var(--bg);font-size:50px">gone</p>'
            '<p data-text style="font-size:60px">first</p><p data-text style="font-size:60px;margin-top:-90px">second</p>'
            '</div></div></section>')
    with chrome.Browser() as b:
        b.open(page.document(body, size="1x1", color="#2563c4"), 1080, 1080)
        found = {f["kind"]: f["value"] for f in b.eval("window.check()")}
        b.open(page.document('<section class="page"><div class="inner"><div class="main"><p data-text style="font-size:60px">one line</p></div></div></section>',
                             size="4x5", color="#2563c4"), 1080, 1350)
        lone = [f["kind"] for f in b.eval("window.check()")]
    assert found["size"] == 12 and found["contrast"] < 1.1 and "overlap" in found and "empty" in lone


@needs_browser
def test_screenshot_cards_are_drawn_in_every_size(con, shot):
    given = screenshot(shot, focus=[0, 0, 1, 0.8], detail=[0.5, 0, 0.3, 0.3], frame="phone") | {"sizes": list(page.SIZES)}
    got = cards.render(con, given)
    assert len(got["assets"]) == 4 and got["notes"] == []


def test_a_print_picture_can_be_cropped(tmp_path):
    from PIL import Image
    path = tmp_path / "print.jpg"
    Image.new("CMYK", (200, 100), (10, 20, 30, 0)).save(path)
    assert cards._part_uri(path, [0, 0, 0.5, 0.5]).startswith("data:image/")


def test_a_16_bit_picture_keeps_its_clear_shade(tmp_path):
    import base64
    import io

    from PIL import Image
    row = (30000).to_bytes(2, "little") * 50 + (30001).to_bytes(2, "little") * 50
    Image.frombytes("I;16", (100, 100), row * 100).save(tmp_path / "clear.png", transparency=30000)
    seen = Image.open(io.BytesIO(base64.b64decode(cards._part_uri(tmp_path / "clear.png", None).split(",")[1]))).convert("RGBA")
    assert seen.getpixel((10, 10))[3] == 0 and seen.getpixel((90, 10))[3] == 255


def test_a_16_bit_picture_keeps_its_content_when_cropped(tmp_path):
    import base64
    import io

    from PIL import Image
    row = (30000).to_bytes(2, "little") * 50 + (3000).to_bytes(2, "little") * 150
    Image.frombytes("I;16", (200, 100), row * 100).save(tmp_path / "deep.png")
    for part in ([0, 0, 0.5, 1], None):
        seen = Image.open(io.BytesIO(base64.b64decode(cards._part_uri(tmp_path / "deep.png", part).split(",")[1]))).convert("L").getextrema()
        assert seen[0] < 20 and 100 < seen[1] < 135
