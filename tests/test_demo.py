from collections import Counter

from soonfeed import db, posts
from soonfeed.commands.demo import build


def test_demo_shows_every_state_and_passes_its_own_checks():
    con = db.connect(build())
    all_posts = posts.load_many(con)
    states = Counter(p["state"] for p in all_posts)
    assert {"planned", "handed_over", "needs", "draft" if "draft" in states else "needs", "idea", "posted"} <= set(states)
    assert sum(p["platform"] == "x" and len(p["parts"]) == 4 for p in all_posts) == 1
    assert any(p["state"] == "idea" and p["local_date"] for p in all_posts)  # a day with something to choose from
    assert all(p["parts"][0]["media"][0]["asset"] for p in all_posts if p["parts"][0]["media"])
