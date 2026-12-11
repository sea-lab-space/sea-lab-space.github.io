"""Tests for bot.py, notify.py, scripts/add_news.py, and the month rules of
scripts/add_publication.py. Run in this folder with:  python -m unittest -v

Slack and GitHub are replaced by fakes, so nothing is sent anywhere.
"""

import io
import json
import logging
import os
import re
import sys
import tempfile
import time
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

import yaml

import bot

logging.disable(logging.CRITICAL)  # The error paths below log on purpose.

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import add_news  # noqa: E402
import add_publication  # noqa: E402

DIRECTIONS_FILE = ROOT / "data" / "research_directions.yaml"
DIRECTION_IDS = [d["id"] for d in yaml.safe_load(DIRECTIONS_FILE.read_text(encoding="utf-8"))["directions"]]


class Recorder:
    """Stands in for Slack's ack() and respond(): remembers how it was called."""

    def __init__(self):
        self.calls = []

    def __call__(self, *args, **kwargs):
        self.calls.append(kwargs if kwargs else {"args": args})

    @property
    def last(self):
        return self.calls[-1]


class FakeWeb:
    """Stands in for urllib: serves the directions file, records GitHub calls."""

    def __init__(self, github_status=204):
        self.github_status = github_status
        self.github = []
        self.directions_fetches = 0

    def __call__(self, request, timeout=None):
        url = request if isinstance(request, str) else request.full_url
        if "raw.githubusercontent.com" in url:
            self.directions_fetches += 1
            return io.BytesIO(DIRECTIONS_FILE.read_bytes())
        self.github.append({"url": url, "body": json.loads(request.data), "headers": dict(request.header_items())})
        if self.github_status >= 400:
            raise urllib.error.HTTPError(url, self.github_status, "no", {}, io.BytesIO(b"no"))
        return io.BytesIO(b"")


def submission(entry, directions=("personal-health-agents",), abstract=None, where=None, project_site=None, month=None):
    """A sent form. Without project_site or month it is a form from before that box existed."""
    values = {
        "entry": {"value": {"value": entry}},
        "directions": {"value": {"selected_options": [{"value": d} for d in directions]}},
        "abstract": {"value": {"value": abstract}},
    }
    if project_site is not None:
        values["project_site"] = {"value": {"value": project_site}}
    if month is not None:
        values["month"] = {"value": {"selected_option": {"value": month} if month else None}}
    return {
        "callback_id": "publication_submit",
        "private_metadata": json.dumps(where or {}),
        "state": {"values": values},
    }


def news_submission(text, kind="award", date="2026-12-11", link=None, where=None):
    """A sent Lab News form."""
    return {
        "callback_id": "news_submit",
        "private_metadata": json.dumps(where or {}),
        "state": {
            "values": {
                "text": {"value": {"value": text}},
                "type": {"value": {"selected_option": {"value": kind}}},
                "date": {"value": {"selected_date": date}},
                "link": {"value": {"value": link}},
            }
        },
    }


def press(action_id, user):
    action = {
        "action_id": action_id,
        "value": json.dumps({"pr": 77, "title": "A Paper", "requester": "UMEMBER", "reply_channel": "UMEMBER", "reply_ts": ""}),
    }
    body = {
        "user": {"id": user},
        "container": {"channel_id": "CADMINS", "message_ts": "111.222"},
        "message": {
            "text": "New publication request: A Paper",
            "blocks": [{"type": "header"}, {"type": "section"}, {"type": "actions", "elements": []}],
        },
    }
    return body, action


class BotTest(unittest.TestCase):
    def setUp(self):
        self.web = FakeWeb()
        self.client = mock.Mock()
        self.ack = Recorder()
        self.respond = Recorder()
        bot._directions.update(at=0.0, list=None)
        for patch in (
            mock.patch.object(bot.urllib.request, "urlopen", self.web),
            mock.patch.dict(os.environ, {"GITHUB_TOKEN": "github-test", "ADMIN_SLACK_IDS": "UADMIN1, UADMIN2"}),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    # ------------------------------------------------------------ the form

    def test_add_paper_opens_the_form_with_every_direction(self):
        bot.on_command(self.ack, {"trigger_id": "TRIGGER", "user_id": "UMEMBER"}, self.client, self.respond)
        self.assertEqual(len(self.ack.calls), 1)
        self.assertEqual(self.respond.calls, [])
        sent = self.client.views_open.call_args.kwargs
        self.assertEqual(sent["trigger_id"], "TRIGGER")
        self.assertEqual(json.loads(sent["view"]["private_metadata"]), {"reply_channel": "UMEMBER"})
        options = sent["view"]["blocks"][2]["element"]["options"]
        self.assertEqual([o["value"] for o in options], DIRECTION_IDS)
        self.assertEqual(options[0]["text"]["text"], "Personal Health Agents")
        self.assertTrue(all(len(o["text"]["text"]) <= 75 for o in options))

    def test_directions_are_fetched_once_within_five_minutes(self):
        bot.load_directions()
        bot.load_directions()
        self.assertEqual(self.web.directions_fetches, 1)
        bot._directions["at"] = time.time() - 6 * 60
        bot.load_directions()
        self.assertEqual(self.web.directions_fetches, 2)

    def test_a_form_that_cannot_open_says_so(self):
        self.client.views_open.side_effect = RuntimeError("expired_trigger_id")
        bot.on_command(self.ack, {"trigger_id": "T", "user_id": "UMEMBER"}, self.client, self.respond)
        self.assertIn("expired_trigger_id", self.respond.last["text"])

    def test_a_mention_gets_a_button_in_the_thread(self):
        bot.on_mention({"channel": "CLAB", "ts": "5.6", "user": "UMEMBER"}, self.client)
        sent = self.client.chat_postMessage.call_args.kwargs
        self.assertEqual((sent["channel"], sent["thread_ts"]), ("CLAB", "5.6"))
        button = sent["blocks"][1]["elements"][0]
        self.assertEqual(button["action_id"], "publication_open")
        self.assertEqual(json.loads(button["value"]), {"reply_channel": "CLAB", "reply_ts": "5.6"})

    def test_the_button_opens_the_form_and_remembers_the_thread(self):
        action = {"value": json.dumps({"reply_channel": "CLAB", "reply_ts": "5.6"})}
        bot.on_open(self.ack, {"trigger_id": "T2"}, action, self.client, self.respond)
        sent = self.client.views_open.call_args.kwargs
        self.assertEqual(json.loads(sent["view"]["private_metadata"]), {"reply_channel": "CLAB", "reply_ts": "5.6"})

    # ------------------------------------------------------- sending a paper

    def test_sending_the_form_starts_the_add_workflow_and_confirms_in_the_thread(self):
        view = submission(
            "@article{x, title={T}}",
            directions=("adaptive-interventions", "beyond-health"),
            abstract="Some abstract.",
            where={"reply_channel": "CLAB", "reply_ts": "5.6"},
        )
        bot.on_submit(self.ack, {"user": {"id": "UMEMBER"}}, view, self.client)
        self.assertEqual(self.ack.calls, [{"args": ()}])
        (call,) = self.web.github
        self.assertTrue(call["url"].endswith("/repos/sea-lab-space/sea-lab-space.github.io/actions/workflows/slack-add-publication.yml/dispatches"))
        self.assertEqual(call["headers"]["Authorization"], "Bearer github-test")
        self.assertEqual(call["body"]["ref"], "main")
        inputs = call["body"]["inputs"]
        self.assertEqual(inputs["entry"], "@article{x, title={T}}")
        self.assertEqual(inputs["directions"], "adaptive-interventions,beyond-health")
        self.assertEqual(inputs["abstract"], "Some abstract.")
        self.assertEqual(json.loads(inputs["context"]), {"requester": "UMEMBER", "reply_channel": "CLAB", "reply_ts": "5.6"})
        sent = self.client.chat_postMessage.call_args.kwargs
        self.assertEqual((sent["channel"], sent["thread_ts"]), ("CLAB", "5.6"))

    def test_the_form_has_an_optional_project_website_box(self):
        bot.on_command(self.ack, {"trigger_id": "T", "user_id": "UMEMBER"}, self.client, self.respond)
        blocks = self.client.views_open.call_args.kwargs["view"]["blocks"]
        (box,) = [b for b in blocks if b.get("block_id") == "project_site"]
        self.assertIs(box["optional"], True)
        self.assertEqual(box["element"]["type"], "url_text_input")
        self.assertEqual(box["element"]["action_id"], "value")

    def test_a_project_website_is_passed_on_to_the_workflow(self):
        view = submission("@article{x, title={T}}", project_site="  https://sea-lab.space/MIND/ ")
        bot.on_submit(self.ack, {"user": {"id": "UMEMBER"}}, view, self.client)
        self.assertEqual(self.ack.calls, [{"args": ()}])
        self.assertEqual(self.web.github[0]["body"]["inputs"]["project_site"], "https://sea-lab.space/MIND/")

    def test_an_empty_or_missing_project_website_sends_no_input(self):
        for project_site in (None, "", "   "):
            self.web.github.clear()
            bot.on_submit(self.ack, {"user": {"id": "UMEMBER"}}, submission("@article{x, title={T}}", project_site=project_site), self.client)
            self.assertNotIn("project_site", self.web.github[0]["body"]["inputs"], repr(project_site))

    def test_a_project_website_that_is_not_a_web_address_is_sent_back(self):
        view = submission("@article{x, title={T}}", project_site="sea-lab.space/MIND")
        bot.on_submit(self.ack, {"user": {"id": "UMEMBER"}}, view, self.client)
        self.assertEqual(self.ack.last["response_action"], "errors")
        self.assertIn("project_site", self.ack.last["errors"])
        self.assertEqual(self.web.github, [])

    def test_the_form_has_an_optional_month_box(self):
        bot.on_command(self.ack, {"trigger_id": "T", "user_id": "UMEMBER"}, self.client, self.respond)
        blocks = self.client.views_open.call_args.kwargs["view"]["blocks"]
        (box,) = [b for b in blocks if b.get("block_id") == "month"]
        self.assertIs(box["optional"], True)
        self.assertEqual(box["element"]["action_id"], "value")
        options = box["element"]["options"]
        self.assertEqual([o["value"] for o in options], [str(m) for m in range(1, 13)])
        self.assertEqual([options[0]["text"]["text"], options[11]["text"]["text"]], ["January", "December"])

    def test_a_month_is_passed_on_to_the_workflow(self):
        bot.on_submit(self.ack, {"user": {"id": "UMEMBER"}}, submission("@article{x, title={T}}", month="6"), self.client)
        self.assertEqual(self.ack.calls, [{"args": ()}])
        self.assertEqual(self.web.github[0]["body"]["inputs"]["month"], "6")

    def test_no_month_or_a_form_without_the_box_sends_no_input(self):
        for month in (None, ""):
            self.web.github.clear()
            bot.on_submit(self.ack, {"user": {"id": "UMEMBER"}}, submission("@article{x, title={T}}", month=month), self.client)
            self.assertNotIn("month", self.web.github[0]["body"]["inputs"], repr(month))

    def test_a_doi_is_accepted_and_from_add_paper_the_confirmation_is_a_direct_message(self):
        view = submission("https://doi.org/10.1145/3613904.3642000", where={"reply_channel": "UMEMBER"})
        bot.on_submit(self.ack, {"user": {"id": "UMEMBER"}}, view, self.client)
        self.assertNotIn("abstract", self.web.github[0]["body"]["inputs"])
        sent = self.client.chat_postMessage.call_args.kwargs
        self.assertEqual(sent["channel"], "UMEMBER")
        self.assertNotIn("thread_ts", sent)

    def test_bibtex_pasted_as_a_code_block_and_an_arxiv_link_are_accepted(self):
        for entry in ("```@article{x, title={T}}```", "arxiv.org/abs/2605.21295"):
            self.web.github.clear()
            bot.on_submit(self.ack, {"user": {"id": "UMEMBER"}}, submission(entry), self.client)
            self.assertEqual(len(self.web.github), 1, entry)

    def test_text_that_is_neither_bibtex_nor_a_doi_is_sent_back_with_an_error(self):
        bot.on_submit(self.ack, {"user": {"id": "UMEMBER"}}, submission("my new CHI paper!"), self.client)
        self.assertEqual(self.ack.last["response_action"], "errors")
        self.assertIn("entry", self.ack.last["errors"])
        self.assertEqual(self.web.github, [])
        self.client.chat_postMessage.assert_not_called()

    def test_when_github_refuses_the_token_the_form_says_so(self):
        self.web.github_status = 401
        bot.on_submit(self.ack, {"user": {"id": "UMEMBER"}}, submission("@article{x, title={T}}"), self.client)
        self.assertIn("token", self.ack.last["errors"]["entry"])
        self.client.chat_postMessage.assert_not_called()

    # --------------------------------------------------------- Lab News

    def test_add_news_opens_the_news_form(self):
        bot.on_news_command(self.ack, {"trigger_id": "TRIGGER", "user_id": "UMEMBER"}, self.client, self.respond)
        self.assertEqual(len(self.ack.calls), 1)
        self.assertEqual(self.respond.calls, [])
        sent = self.client.views_open.call_args.kwargs
        self.assertEqual(sent["trigger_id"], "TRIGGER")
        view = sent["view"]
        self.assertEqual(view["callback_id"], "news_submit")
        self.assertEqual(json.loads(view["private_metadata"]), {"reply_channel": "UMEMBER"})
        boxes = {b["block_id"]: b for b in view["blocks"] if b["type"] == "input"}
        self.assertEqual(list(boxes), ["text", "type", "date", "link"])
        self.assertEqual([o["value"] for o in boxes["type"]["element"]["options"]], list(add_news.TYPES))
        self.assertEqual(boxes["date"]["element"]["initial_date"], time.strftime("%Y-%m-%d"))
        self.assertEqual([name for name, box in boxes.items() if box.get("optional")], ["link"])
        self.assertTrue(all(b["element"]["action_id"] == "value" for b in boxes.values()))
        self.assertEqual(self.web.directions_fetches, 0)

    def test_a_mention_also_offers_lab_news_and_its_button_remembers_the_thread(self):
        bot.on_mention({"channel": "CLAB", "ts": "5.6", "user": "UMEMBER"}, self.client)
        button = self.client.chat_postMessage.call_args.kwargs["blocks"][1]["elements"][1]
        self.assertEqual(button["action_id"], "news_open")
        bot.on_news_open(self.ack, {"trigger_id": "T2"}, button, self.client, self.respond)
        view = self.client.views_open.call_args.kwargs["view"]
        self.assertEqual(view["callback_id"], "news_submit")
        self.assertEqual(json.loads(view["private_metadata"]), {"reply_channel": "CLAB", "reply_ts": "5.6"})

    def test_sending_the_news_form_starts_the_news_workflow_and_confirms_in_the_thread(self):
        view = news_submission(
            "  Congratulations to [Zhihan](/author/zhihan-jiang/)!\nVery well deserved. ",
            where={"reply_channel": "CLAB", "reply_ts": "5.6"},
        )
        bot.on_news_submit(self.ack, {"user": {"id": "UMEMBER"}}, view, self.client)
        self.assertEqual(self.ack.calls, [{"args": ()}])
        (call,) = self.web.github
        self.assertIn("/actions/workflows/slack-add-news.yml/dispatches", call["url"])
        inputs = call["body"]["inputs"]
        self.assertEqual(
            {name: inputs[name] for name in ("date", "type", "text")},
            {
                "date": "2026-12-11",
                "type": "award",
                "text": "Congratulations to [Zhihan](/author/zhihan-jiang/)! Very well deserved.",
            },
        )
        self.assertNotIn("link", inputs)
        self.assertEqual(json.loads(inputs["context"]), {"requester": "UMEMBER", "reply_channel": "CLAB", "reply_ts": "5.6"})
        sent = self.client.chat_postMessage.call_args.kwargs
        self.assertEqual((sent["channel"], sent["thread_ts"]), ("CLAB", "5.6"))

    def test_a_more_link_is_passed_on_and_one_that_is_not_a_web_address_is_sent_back(self):
        view = news_submission("Some news.", link=" https://example.org/award ")
        bot.on_news_submit(self.ack, {"user": {"id": "UMEMBER"}}, view, self.client)
        self.assertEqual(self.web.github[0]["body"]["inputs"]["link"], "https://example.org/award")
        self.web.github.clear()
        bot.on_news_submit(self.ack, {"user": {"id": "UMEMBER"}}, news_submission("Some news.", link="example.org"), self.client)
        self.assertIn("link", self.ack.last["errors"])
        self.assertEqual(self.web.github, [])

    def test_news_with_no_words_is_sent_back(self):
        bot.on_news_submit(self.ack, {"user": {"id": "UMEMBER"}}, news_submission(" \n "), self.client)
        self.assertIn("text", self.ack.last["errors"])
        self.assertEqual(self.web.github, [])
        self.client.chat_postMessage.assert_not_called()

    def test_when_the_news_workflow_cannot_start_the_form_says_so(self):
        self.web.github_status = 401
        bot.on_news_submit(self.ack, {"user": {"id": "UMEMBER"}}, news_submission("Some news."), self.client)
        self.assertIn("token", self.ack.last["errors"]["text"])
        self.client.chat_postMessage.assert_not_called()

    # ------------------------------------------------- approve and decline

    def test_someone_who_is_not_an_admin_cannot_approve(self):
        body, action = press("publication_approve", "UMEMBER")
        bot.on_decision(self.ack, body, action, self.respond)
        self.assertEqual(self.web.github, [])
        self.assertEqual(self.respond.last["response_type"], "ephemeral")
        self.assertIs(self.respond.last["replace_original"], False)
        self.assertIn("<@UADMIN1>, <@UADMIN2>", self.respond.last["text"])

    def test_an_admins_approval_starts_the_decision_workflow_and_removes_the_buttons(self):
        body, action = press("publication_approve", "UADMIN2")
        bot.on_decision(self.ack, body, action, self.respond)
        (call,) = self.web.github
        self.assertIn("/slack-publication-decision.yml/dispatches", call["url"])
        inputs = call["body"]["inputs"]
        self.assertEqual((inputs["pr_number"], inputs["decision"]), ("77", "approve"))
        self.assertEqual(
            json.loads(inputs["context"]),
            {
                "title": "A Paper",
                "requester": "UMEMBER",
                "reply_channel": "UMEMBER",
                "reply_ts": "",
                "actor": "UADMIN2",
                "admin_channel": "CADMINS",
                "admin_ts": "111.222",
            },
        )
        update = self.respond.last
        self.assertIs(update["replace_original"], True)
        self.assertNotIn("actions", [b["type"] for b in update["blocks"]])
        self.assertIn("<@UADMIN2> approved", update["blocks"][-1]["elements"][0]["text"])

    def test_an_admins_decline_is_passed_on_as_a_decline(self):
        body, action = press("publication_decline", "UADMIN1")
        bot.on_decision(self.ack, body, action, self.respond)
        self.assertEqual(self.web.github[0]["body"]["inputs"]["decision"], "decline")
        self.assertIn("declined", self.respond.last["blocks"][-1]["elements"][0]["text"])

    def test_the_buttons_on_a_news_card_start_the_same_workflow(self):
        for action_id, decision in (("news_approve", "approve"), ("news_decline", "decline")):
            self.web.github.clear()
            body, action = press(action_id, "UADMIN1")
            bot.on_decision(self.ack, body, action, self.respond)
            (call,) = self.web.github
            self.assertIn("/slack-publication-decision.yml/dispatches", call["url"])
            self.assertEqual(call["body"]["inputs"]["decision"], decision)
        body, action = press("news_approve", "UMEMBER")
        self.web.github.clear()
        bot.on_decision(self.ack, body, action, self.respond)
        self.assertEqual(self.web.github, [])

    def test_when_the_decision_cannot_start_the_buttons_stay_and_the_admin_is_told(self):
        self.web.github_status = 500
        body, action = press("publication_approve", "UADMIN1")
        bot.on_decision(self.ack, body, action, self.respond)
        self.assertIs(self.respond.last["replace_original"], False)
        self.assertIn("error 500", self.respond.last["text"])

    # ------------------------------------------------------------ settings

    def test_env_file_is_read_without_overriding_the_environment(self):
        path = Path(self.id() + ".env")
        self.addCleanup(path.unlink)
        path.write_text("# comment\nGITHUB_TOKEN=from-file\nSLACK_APP_TOKEN = 'xapp-from-file'\n", encoding="utf-8")
        with mock.patch.dict(os.environ):
            os.environ.pop("SLACK_APP_TOKEN", None)
            bot.load_env(path)
            self.assertEqual(os.environ["GITHUB_TOKEN"], "github-test")
            self.assertEqual(os.environ["SLACK_APP_TOKEN"], "xapp-from-file")


class ApprovalCardTest(unittest.TestCase):
    """notify.py's card in the admins' channel (built only, nothing is sent)."""

    def card_fields(self, summary):
        import notify

        blocks = notify.review_blocks(summary, "12", "https://github.com/o/r/pull/12", {"requester": "UMEMBER"})
        return [b for b in blocks if b["type"] == "section" and "fields" in b][0]["fields"]

    def test_the_card_shows_the_project_website_when_there_is_one(self):
        fields = self.card_fields({"title": "T", "direction_titles": ["X"], "project_site": "https://sea-lab.space/MIND/"})
        self.assertEqual(fields[-1]["text"], "*Project website*\n<https://sea-lab.space/MIND/>")

    def test_without_one_the_card_has_only_directions_and_requester(self):
        fields = self.card_fields({"title": "T", "direction_titles": ["X"], "project_site": ""})
        self.assertEqual([f["text"].split("\n")[0] for f in fields], ["*Research directions*", "*Requested by*"])

    def test_the_card_says_when_the_bibtex_has_no_month(self):
        import notify

        def notes(**summary):
            blocks = notify.review_blocks({"title": "T", "has_abstract": True, **summary}, "12", "https://github.com/o/r/pull/12", {})
            return [b for b in blocks if b["type"] == "context"][0]["elements"][0]["text"]

        self.assertEqual(notes(has_month=False), "No month in the BibTeX, so the site dates it January 1. Nothing is published until you approve.")
        self.assertEqual(notes(has_month=True), "Nothing is published until you approve.")

    def news_card(self, **summary):
        import notify

        summary = {"title": "T", "date": "2026-12-11", "type": "award", "text": "Some news.", "link": "", **summary}
        return notify.news_review_blocks(summary, "12", "https://github.com/o/r/pull/12", {"requester": "UMEMBER"})

    def test_the_news_card_shows_the_item_with_links_an_admin_can_open(self):
        blocks = self.news_card(
            text="Our paper [MIND](/publication/zou-mind-2026/) is in *ACM CHI 2026*! See [R&D](https://example.org/?a=1&b=2)."
        )
        self.assertEqual(
            blocks[1]["text"]["text"],
            "Our paper <https://sea-lab.space/publication/zou-mind-2026/|MIND> is in _ACM CHI 2026_! "
            "See <https://example.org/?a=1&amp;b=2|R&amp;D>.",
        )
        self.assertEqual([f["text"] for f in blocks[2]["fields"]], ["*Type*\nAward", "*Date*\n2026-12-11", "*Requested by*\n<@UMEMBER>"])

    def test_the_news_card_shows_the_more_link_when_there_is_one(self):
        fields = self.news_card(link="https://example.org/award")[2]["fields"]
        self.assertEqual(fields[-1]["text"], "*More link*\n<https://example.org/award>")

    def test_each_cards_buttons_are_named_for_its_kind_of_request(self):
        import notify

        publication = notify.review_blocks({"title": "T"}, "12", "https://github.com/o/r/pull/12", {})[-1]
        for kind, buttons in (("publication", publication), ("news", self.news_card()[-1])):
            self.assertEqual(buttons["block_id"], f"{kind}_decision")
            self.assertEqual([b["action_id"] for b in buttons["elements"]], [f"{kind}_approve", f"{kind}_decline", f"{kind}_view"])
            self.assertEqual(json.loads(buttons["elements"][0]["value"])["pr"], 12)


class PublicationMonthTest(unittest.TestCase):
    """The month rules of scripts/add_publication.py. Adding a paper itself
    needs the import tool, which the bot's server does not have."""

    def test_a_month_is_found_in_month_or_in_a_dated_date(self):
        for entry in ({"month": "June"}, {"month": "jun"}, {"month": "6"}, {"date": "2026-06"}, {"date": "2026-01-15"}):
            self.assertTrue(add_publication.has_month(entry), entry)
        for entry in ({}, {"year": "2026"}, {"date": "2026"}, {"month": " "}):
            self.assertFalse(add_publication.has_month(entry), entry)

    def test_the_month_from_the_form_is_a_number_from_1_to_12_or_nothing(self):
        self.assertEqual([add_publication.check_month(m) for m in ("", None, " ", "1", "12", " 6 ")], [None, None, None, 1, 12, 6])
        for month in ("0", "13", "June", "-1", "1.5"):
            with self.assertRaises(add_publication.UserError, msg=month):
                add_publication.check_month(month)


class NewsScriptTest(unittest.TestCase):
    """scripts/add_news.py, on a copy of data/news.yaml. The site's file is not touched."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.news = Path(folder.name) / "news.yaml"
        self.before = (ROOT / "data" / "news.yaml").read_text(encoding="utf-8")
        self.news.write_text(self.before, encoding="utf-8")
        patch = mock.patch.object(add_news, "NEWS", self.news)
        patch.start()
        self.addCleanup(patch.stop)

    def items(self):
        return yaml.safe_load(self.news.read_text(encoding="utf-8"))

    def test_the_types_are_the_ones_the_site_and_the_form_know(self):
        template = (ROOT / "layouts" / "partials" / "blocks" / "news.html").read_text(encoding="utf-8")
        on_the_site = re.findall(r'^\s+"(\w+)"\s+\(dict "icon"', template, re.M)
        self.assertEqual(list(add_news.TYPES), on_the_site)
        self.assertEqual(list(bot.NEWS_TYPES), on_the_site)

    def test_an_item_goes_to_the_top_of_the_list_and_nothing_else_changes(self):
        text = 'Won the "Best Paper" award for [MIND](/publication/zou-mind-2026/) at *ACM CHI 2026*, a back\\slash too.'
        summary = add_news.add_news("2026-12-11", "Award", f"  {text}\n", "https://example.org/a?b=1&c=2")
        after = self.news.read_text(encoding="utf-8")
        first = self.before.index("\n- date:") + 1
        self.assertEqual(after[:first], self.before[:first])
        self.assertTrue(after.endswith(self.before[first:]))
        self.assertEqual(
            self.items()[0],
            {"date": "2026-12-11", "type": "award", "text": text, "link": "https://example.org/a?b=1&c=2"},
        )
        self.assertEqual(len(self.items()), len(yaml.safe_load(self.before)) + 1)
        self.assertEqual(summary["title"], 'Won the "Best Paper" award for MIND at ACM CHI 2026, a back\\slash too')
        self.assertRegex(summary["id"], r"^2026-12-11-[0-9a-f]{8}$")

    def test_an_item_without_a_more_link_has_no_link_line(self):
        add_news.add_news("2026-12", "talk", "Orson gave a talk.")
        self.assertEqual(self.items()[0], {"date": "2026-12", "type": "talk", "text": "Orson gave a talk."})

    def test_what_the_site_would_not_build_or_link_is_refused_and_nothing_is_written(self):
        existing = yaml.safe_load(self.before)[0]["text"]
        for date, kind, text, link in (
            ("2026-13", "award", "x", ""),
            ("2026", "award", "x", ""),
            ("2026-12", "awards", "x", ""),
            ("2026-12", "award", "  ", ""),
            ("2026-12", "award", "x", "example.org"),
            ("2026-12", "paper", "Our paper [X](/publication/no-such-paper-2026/) is out!", ""),
            ("2026-12", "people", existing, ""),
        ):
            with self.assertRaises(add_news.UserError, msg=(date, kind, text, link)):
                add_news.add_news(date, kind, text, link)
        self.assertEqual(self.news.read_text(encoding="utf-8"), self.before)

    def test_two_requests_approved_in_a_row_are_both_kept(self):
        first = add_news.insert_item(self.before, {"date": "2026-12", "type": "talk", "text": "First."})
        second = add_news.insert_item(self.before, {"date": "2026-12", "type": "press", "text": "Second.", "link": "https://example.org/"})
        merged = add_news.merge_news(self.before, first, second)
        texts = [item["text"] for item in yaml.safe_load(merged)]
        self.assertEqual(texts[:2], ["Second.", "First."])
        self.assertEqual(texts[2:], [item["text"] for item in yaml.safe_load(self.before)])
        self.assertEqual(merged, add_news.insert_item(first, {"date": "2026-12", "type": "press", "text": "Second.", "link": "https://example.org/"}))

    def test_a_merge_does_not_bring_back_what_main_changed_since(self):
        branch = add_news.insert_item(self.before, {"date": "2026-12", "type": "talk", "text": "New."})
        old = yaml.safe_load(self.before)[0]["text"]
        main = self.before.replace(old, "Reworded on main.")
        texts = [item["text"] for item in yaml.safe_load(add_news.merge_news(self.before, main, branch))]
        self.assertEqual(texts[:2], ["New.", "Reworded on main."])
        self.assertNotIn(old, texts)


class RoutingTest(unittest.TestCase):
    """Each kind of Slack request reaches a handler, through Slack's own library."""

    def test_every_request_the_bot_expects_has_a_handler(self):
        from slack_bolt import BoltRequest
        from slack_sdk import WebClient

        handled = []

        def stub(name):
            def handler(ack):
                handled.append(name)
                ack()
            return handler

        names = (
            "on_command", "on_open", "on_submit", "on_decision", "on_view_changes",
            "on_news_command", "on_news_open", "on_news_submit",
        )
        # What Slack answers to "who am I?", which the library asks first.
        identity = mock.MagicMock(headers={})
        identity.get = {"ok": True, "team_id": "T1", "user_id": "UBOT", "bot_id": "BBOT"}.get
        with mock.patch.multiple(bot, **{name: stub(name) for name in names}), \
                mock.patch.object(WebClient, "auth_test", return_value=identity), \
                mock.patch.dict(os.environ, {"SLACK_BOT_TOKEN": "xoxb-test"}):
            app = bot.build_app(token_verification_enabled=False)
            requests = [
                {"command": "/add-paper", "trigger_id": "T", "user_id": "U", "team_id": "T1"},
                {"type": "view_submission", "team": {"id": "T1"}, "user": {"id": "U"}, "view": {"type": "modal", "callback_id": "publication_submit"}},
            ] + [
                {"type": "block_actions", "team": {"id": "T1"}, "user": {"id": "U"}, "actions": [{"type": "button", "action_id": action_id}]}
                for action_id in ("publication_open", "publication_approve", "publication_decline", "publication_view")
            ] + [
                {"command": "/add-news", "trigger_id": "T", "user_id": "U", "team_id": "T1"},
                {"type": "view_submission", "team": {"id": "T1"}, "user": {"id": "U"}, "view": {"type": "modal", "callback_id": "news_submit"}},
            ] + [
                {"type": "block_actions", "team": {"id": "T1"}, "user": {"id": "U"}, "actions": [{"type": "button", "action_id": action_id}]}
                for action_id in ("news_open", "news_approve", "news_decline", "news_view")
            ]
            for body in requests:
                response = app.dispatch(BoltRequest(body=body, mode="socket_mode"))
                self.assertEqual(response.status, 200, body)
        self.assertEqual(
            handled,
            ["on_command", "on_submit", "on_open", "on_decision", "on_decision", "on_view_changes"]
            + ["on_news_command", "on_news_submit", "on_news_open", "on_decision", "on_decision", "on_view_changes"],
        )


if __name__ == "__main__":
    unittest.main()
