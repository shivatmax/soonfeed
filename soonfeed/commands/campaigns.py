"""`soonfeed campaign ...`: list campaigns and templates, and start a campaign, empty or from a template. JSON out."""

from __future__ import annotations

from .. import db, posts, templates
from ..posts import Invalid
from .posts import ONLY_A_PERSON, Parser, command, view


@command
def run_list(con, a):
    ids: dict[int, list] = {}
    for p in posts.load_many(con):
        ids.setdefault(p["sequence_id"], []).append(p["id"])
    return [{"id": s["id"], "name": s["name"], "notes": s["notes"], "posts": ids.get(s["id"], [])} for s in posts.sequences(con)]


@command
def run_templates(con, a):
    return templates.listing(con.ws)


@command
def run_new(con, a):
    if not a.template:
        if a.date or a.time:
            raise Invalid("--date and --time go with --template; without one, give each post its own day")
        return {"campaign": posts.sequence_create(con, a.name, a.notes), "posts": []}
    if not a.date:
        raise Invalid("give the template's main day with --date, like 2030-05-14")
    times = {}
    for item in a.time:
        site, _, clock = item.partition("=")
        if site not in posts.PLATFORMS or not templates.CLOCK.fullmatch(clock):
            raise Invalid("--time is given per platform, like linkedin=09:30")
        times[site] = clock
    with db.tx(con):
        campaign, made = templates.create_campaign(con, a.template, a.name, a.date, times)
        if a.notes:
            campaign = posts.sequence_update(con, campaign["id"], notes=a.notes)
    return {"campaign": campaign, "posts": [view(con, p) for p in made]}


def add(sub) -> None:
    top = sub.add_parser("campaign", help="plan a series of posts, empty or from a template", description=f"Everything made here is a draft. {ONLY_A_PERSON}")
    inner = top.add_subparsers(dest="what", required=True, parser_class=Parser)
    for name, text, fn in (("list", "campaigns and the ids of their posts", run_list), ("templates", "the shapes a campaign can start from", run_templates),
                           ("new", "start a campaign; with --template, also its draft posts", run_new)):
        s = inner.add_parser(name, help=text, description=f"{text[0].upper()}{text[1:]}.")
        s.add_argument("project")
        s.set_defaults(fn=fn)
    s.add_argument("name")
    s.add_argument("--notes", default="", help="what it is for")
    s.add_argument("--template", metavar="ID", help="from `soonfeed campaign templates`")
    s.add_argument("--date", metavar="YYYY-MM-DD", help="the template's main day (its anchor), such as launch day")
    s.add_argument("--time", action="append", default=[], metavar="SITE=HH:MM", help="use this time for every post on a platform, like linkedin=09:30; can repeat")
