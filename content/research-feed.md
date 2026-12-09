---
# Not a page for people. This file makes Hugo write /research/feed.json: the
# Research page as data (layouts/_default/research-feed.json). orsonxu.com reads
# it when it builds, so its Research section follows this site.
# Nothing here needs editing when a paper is added. See "Research feed" in the
# README.
title: Research feed
layout: research-feed
outputs: [JSON]
url: /research/feed.json
# Keep it out of page lists, the search index and the sitemap.
build:
  list: never
---
