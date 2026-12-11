#!/usr/bin/env python3
"""Add one Lab News item to data/news.yaml, the way README.md describes doing by hand.

Given the item's date, type and text, it:
  1. checks them the way the site's build does
     (layouts/partials/blocks/news.html),
  2. checks that every paper the text links to, as /publication/<folder>/,
     is on the site,
  3. stops if the same text is already in Lab News,
  4. puts the item at the top of the list, below the header comment.

Nothing is written until every check has passed. It does not commit.

The Slack bot's workflow (.github/workflows/slack-add-news.yml) runs this
script. You can run it yourself too, from the repo root:

    python3 scripts/add_news.py --date 2026-11 --type award \
        --text "Congratulations to [Zhihan](/author/zhihan-jiang/) on ...!"

`--merge` is a separate mode for the bot's approval workflow. See
merge_news() below.
"""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
NEWS = ROOT / "data" / "news.yaml"
PUBS = ROOT / "content" / "publication"

# The types and the date format that layouts/partials/blocks/news.html
# accepts. It stops the build on anything else, so keep the two the same.
TYPES = ("paper", "award", "grant", "people", "teaching", "service", "talk", "press")
DATE = re.compile(r"\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?")
WEB_ADDRESS = re.compile(r"https?://[^\s\"'<>]+")
MARKDOWN_LINK = re.compile(r"\[([^\]]*)\]\(([^)\s]*)\)")
# A link the site turns into a link to the paper itself
# (layouts/_default/_markup/render-link.html).
PAPER_LINK = re.compile(r"/publication/([^/?#]+)/?")
# Where the list starts in the file: the first "- " at the start of a line.
FIRST_ITEM = re.compile(r"^- ", re.M)
TITLE_LENGTH = 80


class UserError(Exception):
    """A problem the person who asked for the item can fix. Shown to them."""


def check_item(date, kind, text, link=""):
    """The item as it goes into the file, or a UserError saying what is wrong."""
    date = date.strip()
    kind = kind.strip().lower()
    text = " ".join(text.split())
    link = link.strip()
    if not DATE.fullmatch(date):
        raise UserError(f"The date '{date}' has to look like 2026-04 or 2026-04-15.")
    if kind not in TYPES:
        raise UserError(f"The type '{kind}' is not one of {', '.join(TYPES)}.")
    if not text:
        raise UserError("The text is empty.")
    if link and not WEB_ADDRESS.fullmatch(link):
        raise UserError(
            f"The link '{link}' is not a full web address. Give it as https://..., "
            "or leave it empty."
        )
    for _, target in MARKDOWN_LINK.findall(text):
        paper = PAPER_LINK.fullmatch(target)
        if paper and not (PUBS / paper.group(1) / "index.md").exists():
            raise UserError(
                f"The text links to {target}, but the site has no paper in "
                f"content/publication/{paper.group(1)}/. Check the folder name. "
                "A new paper has to be on the site before its news item."
            )
    item = {"date": date, "type": kind, "text": text}
    if link:
        item["link"] = link
    return item


def format_item(item):
    """One item in the layout the file already uses."""
    lines = [
        f'- date: "{item["date"]}"',
        f"  type: {item['type']}",
        # A JSON string is also a YAML double-quoted string.
        f"  text: {json.dumps(item['text'], ensure_ascii=False)}",
    ]
    if item.get("link"):
        lines.append(f"  link: {json.dumps(item['link'], ensure_ascii=False)}")
    return "\n".join(lines) + "\n"


def insert_item(file_text, item):
    """The file's text with the item at the top of the list."""
    first = FIRST_ITEM.search(file_text)
    at = first.start() if first else len(file_text)
    new_text = file_text[:at] + format_item(item) + file_text[at:]
    if (yaml.safe_load(new_text) or [None])[0] != item:
        raise RuntimeError("data/news.yaml does not read back as written. Has its layout changed?")
    return new_text


def summarize(item):
    """What the workflow and the Slack messages need to know about the item."""
    # Plain words with no closing full stop, to read well inside a sentence.
    plain = MARKDOWN_LINK.sub(r"\1", item["text"]).replace("*", "").rstrip(".!")
    if len(plain) > TITLE_LENGTH:
        plain = plain[: TITLE_LENGTH - 3].rstrip() + "..."
    digest = hashlib.sha1(item["text"].encode("utf-8")).hexdigest()[:8]
    return {
        "ok": True,
        "date": item["date"],
        "type": item["type"],
        "text": item["text"],
        "link": item.get("link", ""),
        # A news item has no title, so its first words stand in for one.
        "title": plain,
        # Names the bot's branch. The same text sent twice gets the same name.
        "id": f"{item['date']}-{digest}",
    }


def add_news(date, kind, text, link=""):
    item = check_item(date, kind, text, link)
    file_text = NEWS.read_text(encoding="utf-8")
    for other in yaml.safe_load(file_text) or []:
        if other.get("text") == item["text"]:
            raise UserError(f"This item is already in Lab News, dated {other.get('date')}.")
    NEWS.write_text(insert_item(file_text, item), encoding="utf-8")
    return summarize(item)


# ------------------------------------------------ merging two news files

def merge_news(base_text, main_text, branch_text):
    """The news file after merging a bot branch: main's file, with the items
    the branch added on top. `base_text` is the file the branch started from.

    Every bot branch puts its item at the top of the list, so two items
    waiting for approval at the same time always conflict there. git cannot
    settle that on its own, and the answer is always "keep both".
    """
    base = yaml.safe_load(base_text) or []
    present = yaml.safe_load(main_text) or []
    merged = main_text
    # Last one first, so several added items keep their order.
    for item in reversed(yaml.safe_load(branch_text) or []):
        if item not in base and item not in present:
            merged = insert_item(merged, item)
    return merged


# -------------------------------------------------------------------- cli

def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--date", default="", help="when it happened, as YYYY-MM or YYYY-MM-DD")
    parser.add_argument("--type", default="", help="one of: " + ", ".join(TYPES))
    parser.add_argument("--text", default="", help="the item, in Markdown, one or two sentences")
    parser.add_argument("--link", default="", help="an extra external page, shown as a separate More link")
    parser.add_argument("--summary", help="write the result here as JSON")
    parser.add_argument(
        "--merge",
        nargs=3,
        metavar=("BASE", "MAIN", "BRANCH"),
        help="print MAIN's file plus the items BRANCH added since BASE, and stop",
    )
    args = parser.parse_args()

    if args.merge:
        base, main_file, branch = (Path(p).read_text(encoding="utf-8") for p in args.merge)
        sys.stdout.write(merge_news(base, main_file, branch))
        return 0

    try:
        summary = add_news(args.date, args.type, args.text, args.link)
        code = 0
        print(f"Added to the top of data/news.yaml: {summary['title']}")
        print("Review it there, then commit.")
    except UserError as error:
        # The text goes back to the person, so they need not type it again.
        summary = {"ok": False, "error": str(error), "text": args.text}
        code = 2
        print(f"Not added: {error}", file=sys.stderr)
    if args.summary:
        Path(args.summary).write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return code


if __name__ == "__main__":
    sys.exit(main())
