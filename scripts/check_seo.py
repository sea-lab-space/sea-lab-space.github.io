#!/usr/bin/env python3
"""Check the built site for search and AI discoverability problems.

Run it after a Hugo build, from the repository root:

    hugo --minify
    python scripts/check_seo.py            # reads ./public
    python scripts/check_seo.py some/dir   # or another build folder

It reads the HTML that will be published, so it checks what a crawler sees,
not what the templates intend. See "Search and AI discoverability" in
README.md for what each part of the site does.

Fails (exit 1) when:
  1. robots.txt is missing, does not name the sitemap, or shuts out a search
     engine, an AI search crawler, or everyone ("User-agent: *").
  2. sitemap.xml is missing or lists a page that does not exist, a page marked
     "noindex", or the same page twice; or a page that should be found (not
     "noindex") is missing from it.
  3. A page that should be found has no <title>, no description, no canonical
     link to itself, or no <h1>; or two such pages share a title or a
     description.
  4. A page's structured data (JSON-LD) is not valid JSON, has no "@graph",
     defines the same "@id" twice, points to an "@id" that no page defines,
     or has a dateCreated or dateModified that is not a full date and time
     with its offset (Google reads a date alone as invalid).
  5. The homepage does not describe the lab, a paper page does not describe
     its paper (title, authors), or a member profile does not describe the
     person.
  6. A page that should be found is an orphan: no other such page links to it.
  7. A research direction shown on the Research page has no page of its own
     (content/research/<id>.md), or that page's title differs from the
     direction's title in data/research_directions.yaml.
  8. /llms.txt is missing.

Warns (exit 0) about descriptions that are very short or very long, pages
with more than one <h1>, and "nosnippet" or "noarchive", which keep a page out
of AI answers.

It needs PyYAML (`pip install pyyaml`) and nothing else.
"""

from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urldefrag, urljoin, urlparse
from xml.etree import ElementTree

import yaml

ROOT = Path(__file__).resolve().parent.parent

# Crawlers that must be allowed to read the site. Training crawlers are left
# out on purpose: opting out of training is a choice the lab may make later,
# and it does not affect search.
MUST_ALLOW = ["*", "googlebot", "bingbot", "oai-searchbot", "claude-searchbot", "perplexitybot"]

DESCRIPTION_MIN = 50
DESCRIPTION_MAX = 400


# dateCreated and dateModified are a date and a time with its offset, such as
# 2026-12-09T14:05:31-05:00. Google reports a date alone in a ProfilePage as
# 'Invalid datetime value'.
DATETIME = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})")


def bad_datetimes(node: object) -> list[tuple[str, object]]:
    """Every dateCreated or dateModified in the structured data that is not a full date and time."""
    found: list[tuple[str, object]] = []
    if isinstance(node, list):
        for item in node:
            found += bad_datetimes(item)
    elif isinstance(node, dict):
        for key, value in node.items():
            if key in ("dateCreated", "dateModified") and not (isinstance(value, str) and DATETIME.fullmatch(value)):
                found.append((key, value))
            else:
                found += bad_datetimes(value)
    return found


class Page(HTMLParser):
    """Collects what the checks need from one HTML file."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.titles: list[str] = []
        self.meta: dict[str, str] = {}
        self.canonical: list[str] = []
        self.h1: list[str] = []
        self.links: list[str] = []
        self.jsonld: list[str] = []
        self.refresh = False
        self._capture: str | None = None
        self._buffer: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {k: (v or "") for k, v in attrs}
        if tag == "title" and not self.titles and self._capture is None:
            self._start("title")
        elif tag == "h1" and self._capture is None:
            self._start("h1")
        elif tag == "script" and a.get("type") == "application/ld+json":
            self._start("jsonld")
        elif tag == "meta":
            if a.get("http-equiv", "").lower() == "refresh":
                self.refresh = True
            name = (a.get("name") or a.get("property") or "").lower()
            if name:
                self.meta.setdefault(name, a.get("content", ""))
        elif tag == "link" and a.get("rel", "").lower() == "canonical":
            self.canonical.append(a.get("href", ""))
        elif tag == "a" and a.get("href"):
            self.links.append(a["href"])

    def handle_endtag(self, tag: str) -> None:
        wanted = {"title": "title", "h1": "h1", "script": "jsonld"}.get(tag)
        if wanted and self._capture == wanted:
            text = "".join(self._buffer)
            if wanted == "jsonld":
                self.jsonld.append(text)
            else:
                text = " ".join(text.split())
                (self.titles if wanted == "title" else self.h1).append(text)
            self._capture = None

    def handle_data(self, data: str) -> None:
        if self._capture:
            self._buffer.append(data)

    def _start(self, what: str) -> None:
        self._capture = what
        self._buffer = []


def base_url() -> str:
    for name in ("config/_default/hugo.yaml", "hugo.yaml"):
        path = ROOT / name
        if path.exists():
            url = (yaml.safe_load(path.read_text(encoding="utf-8")) or {}).get("baseURL")
            if url:
                return url.rstrip("/") + "/"
    sys.exit("check_seo: no baseURL found in the Hugo config")


def walk(node, defined: set[str], referenced: set[str], types: dict[str, list[dict]]) -> None:
    """Record every @id a JSON-LD tree defines, every @id it only points to,
    and its nodes by @type."""
    if isinstance(node, list):
        for item in node:
            walk(item, defined, referenced, types)
    elif isinstance(node, dict):
        keys = set(node) - {"@context"}
        if "@id" in node:
            if keys == {"@id"}:
                referenced.add(node["@id"])
            else:
                defined.add(node["@id"])
        kinds = node.get("@type", [])
        for kind in [kinds] if isinstance(kinds, str) else kinds:
            types[kind].append(node)
        for value in node.values():
            walk(value, defined, referenced, types)


def main() -> int:
    public = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "public"
    if not (public / "index.html").exists():
        sys.exit(f"check_seo: {public} has no index.html. Build the site first (hugo --minify).")
    base = base_url()
    host = urlparse(base).netloc
    errors: list[str] = []
    warnings: list[str] = []

    entity = yaml.safe_load((ROOT / "data/site_entity.yaml").read_text(encoding="utf-8"))
    external = {urljoin(base, p["url"].lstrip("/")) for p in entity.get("external_pages") or []}
    known_ids = {entity["pi"]["id"]}

    # ---- 1. robots.txt ----
    robots = public / "robots.txt"
    if not robots.exists():
        errors.append("robots.txt is missing")
    else:
        groups: list[tuple[list[str], list[str]]] = []
        agents: list[str] = []
        rules: list[str] = []
        sitemap_named = False
        for raw in robots.read_text(encoding="utf-8").splitlines():
            line = raw.split("#", 1)[0].strip()
            if ":" not in line:
                continue
            field, value = (part.strip() for part in line.split(":", 1))
            field = field.lower()
            if field == "user-agent":
                if rules:
                    groups.append((agents, rules))
                    agents, rules = [], []
                agents.append(value.lower())
            elif field in ("allow", "disallow"):
                rules.append(f"{field}:{value}")
            elif field == "sitemap":
                sitemap_named = sitemap_named or value == urljoin(base, "sitemap.xml")
        if agents:
            groups.append((agents, rules))
        if not sitemap_named:
            errors.append(f"robots.txt does not name {urljoin(base, 'sitemap.xml')}")
        for agents, rules in groups:
            if "disallow:/" in rules:
                for agent in agents:
                    if agent in MUST_ALLOW:
                        errors.append(f'robots.txt shuts out "{agent}" (Disallow: /)')

    # ---- Read every page ----
    pages: dict[str, Page] = {}
    for path in sorted(public.rglob("index.html")):
        rel = path.parent.relative_to(public).as_posix()
        url = base if rel == "." else f"{base}{rel}/"
        page = Page()
        page.feed(path.read_text(encoding="utf-8"))
        if page.refresh:  # an alias page that only redirects
            continue
        pages[url] = page

    def noindex(page: Page) -> bool:
        return "noindex" in page.meta.get("robots", "").lower()

    findable = {url: page for url, page in pages.items() if not noindex(page) and not url.endswith("/404/")}

    # ---- 2. sitemap.xml ----
    sitemap = public / "sitemap.xml"
    listed: list[str] = []
    if not sitemap.exists():
        errors.append("sitemap.xml is missing")
    else:
        ns = {"s": "http://www.sitemaps.org/schemas/sitemaps/0.9"}
        tree = ElementTree.parse(sitemap)
        ns = {"s": tree.getroot().tag.split("}")[0].strip("{")}
        for entry in tree.getroot().findall("s:url", ns):
            loc = (entry.findtext("s:loc", default="", namespaces=ns) or "").strip()
            listed.append(loc)
            lastmod = entry.findtext("s:lastmod", default="", namespaces=ns)
            if lastmod and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", lastmod.strip()):
                errors.append(f"sitemap.xml: {loc} has a lastmod that is not YYYY-MM-DD: {lastmod!r}")
        for loc in sorted({u for u in listed if listed.count(u) > 1}):
            errors.append(f"sitemap.xml lists {loc} more than once")
        for loc in listed:
            if loc in external:
                continue
            if loc not in pages:
                errors.append(f"sitemap.xml lists {loc}, which the build does not produce")
            elif loc not in findable:
                errors.append(f'sitemap.xml lists {loc}, which is marked "noindex"')
        for url in findable:
            if url not in listed:
                errors.append(f"{url} is not in sitemap.xml and is not marked noindex")

    # ---- 3. titles, descriptions, canonicals, headings ----
    by_title: dict[str, list[str]] = defaultdict(list)
    by_description: dict[str, list[str]] = defaultdict(list)
    for url, page in findable.items():
        title = page.titles[0] if page.titles else ""
        description = " ".join(page.meta.get("description", "").split())
        if not title:
            errors.append(f"{url} has no <title>")
        else:
            by_title[title].append(url)
        if not description:
            errors.append(f"{url} has no meta description")
        else:
            by_description[description].append(url)
            if len(description) < DESCRIPTION_MIN:
                warnings.append(f"{url}: the description is only {len(description)} characters")
            elif len(description) > DESCRIPTION_MAX:
                warnings.append(f"{url}: the description is {len(description)} characters (over {DESCRIPTION_MAX})")
        if page.canonical != [url]:
            errors.append(f"{url}: the canonical link should be the page's own address, found {page.canonical}")
        if not page.h1:
            errors.append(f"{url} has no <h1>")
        elif len(page.h1) > 1:
            warnings.append(f"{url} has {len(page.h1)} <h1> headings")
        robots_meta = page.meta.get("robots", "").lower()
        for word in ("nosnippet", "noarchive"):
            if word in robots_meta:
                warnings.append(f'{url} is marked "{word}", which keeps it out of AI answers')
    for title, urls in by_title.items():
        if len(urls) > 1:
            errors.append(f'{len(urls)} pages share the title "{title}": {", ".join(urls[:4])}')
    for description, urls in by_description.items():
        if len(urls) > 1:
            errors.append(f'{len(urls)} pages share one description ("{description[:60]}…"): {", ".join(urls[:4])}')

    # ---- 4. structured data ----
    all_defined: set[str] = set()
    per_page: dict[str, tuple[set[str], dict[str, list[dict]]]] = {}
    for url, page in findable.items():
        defined: set[str] = set()
        referenced: set[str] = set()
        types: dict[str, list[dict]] = defaultdict(list)
        if not page.jsonld:
            errors.append(f"{url} has no structured data")
        for block in page.jsonld:
            try:
                data = json.loads(block)
            except json.JSONDecodeError as exc:
                errors.append(f"{url}: structured data is not valid JSON ({exc})")
                continue
            if "@graph" not in data or data.get("@context") != "https://schema.org":
                errors.append(f'{url}: structured data should be {{"@context": "https://schema.org", "@graph": [...]}}')
                continue
            top = [n["@id"] for n in data["@graph"] if isinstance(n, dict) and "@id" in n]
            for dup in sorted({i for i in top if top.count(i) > 1}):
                errors.append(f"{url}: structured data defines {dup} twice")
            for key, value in bad_datetimes(data["@graph"]):
                errors.append(f"{url}: {key} should be a date and time with its offset, such as 2026-12-09T14:05:31-05:00, found {value!r}")
            walk(data["@graph"], defined, referenced, types)
        all_defined |= defined
        per_page[url] = (referenced - defined, types)
    for url, (dangling, _) in per_page.items():
        for ref in sorted(dangling - all_defined - known_ids):
            errors.append(f"{url}: structured data points to {ref}, which no page defines")

    # ---- 5. the right description on the right page ----
    org_id = urljoin(base, entity["organization"]["id"])
    home_types = per_page.get(base, (set(), {}))[1]
    orgs = [n for n in home_types.get(entity["organization"]["type"], []) if n.get("@id") == org_id]
    if not orgs or not orgs[0].get("description"):
        errors.append(f"the homepage's structured data does not describe the lab ({org_id})")
    for url, (_, types) in per_page.items():
        page = findable[url]
        rel = url[len(base):]
        if re.fullmatch(r"publication/[^/]+/", rel):
            articles = [n for n in types.get("ScholarlyArticle", []) if n.get("@id") == f"{url}#article"]
            full = [n for n in articles if n.get("author")]
            if not full:
                errors.append(f"{url}: no ScholarlyArticle with authors in the structured data")
            elif page.h1 and full[0].get("name") != page.h1[0]:
                errors.append(f"{url}: the structured data title differs from the page's <h1>")
        elif re.fullmatch(r"author/[^/]+/", rel):
            if not types.get("ProfilePage") or not types.get("Person"):
                errors.append(f"{url}: a member profile needs ProfilePage and Person structured data")

    # ---- 6. orphans ----
    linked_from: dict[str, set[str]] = defaultdict(set)
    for url, page in findable.items():
        for href in page.links:
            target = urldefrag(urljoin(url, href))[0].split("?", 1)[0]
            if urlparse(target).netloc == host and target != url:
                linked_from[target].add(url)
    for url in findable:
        if url != base and not linked_from.get(url):
            errors.append(f"{url} is an orphan: no other page links to it")

    # ---- 7. research direction pages ----
    directions = yaml.safe_load((ROOT / "data/research_directions.yaml").read_text(encoding="utf-8"))["directions"]
    for direction in directions:
        if direction.get("hidden") or direction.get("research_page") is False:
            continue
        stub = ROOT / "content" / "research" / f"{direction['id']}.md"
        if not stub.exists():
            errors.append(f"direction \"{direction['id']}\" has no page: add content/research/{direction['id']}.md")
            continue
        match = re.match(r"---\n(.*?)\n---", stub.read_text(encoding="utf-8"), re.S)
        front = yaml.safe_load(match.group(1)) if match else {}
        if front.get("direction") != direction["id"]:
            errors.append(f"{stub.relative_to(ROOT)}: `direction` should be {direction['id']}")
        if front.get("title") != direction["title"]:
            errors.append(f"{stub.relative_to(ROOT)}: `title` should match the data file: {direction['title']}")

    # ---- 8. llms.txt ----
    llms = public / "llms.txt"
    if not llms.exists() or not llms.read_text(encoding="utf-8").startswith("# "):
        errors.append("llms.txt is missing or does not start with a '# ' heading")

    for line in warnings:
        print(f"warning: {line}")
    for line in errors:
        print(f"ERROR: {line}")
    print(
        f"check_seo: {len(pages)} pages read, {len(findable)} meant to be found, "
        f"{len(listed)} in sitemap.xml, {len(errors)} errors, {len(warnings)} warnings"
    )
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
