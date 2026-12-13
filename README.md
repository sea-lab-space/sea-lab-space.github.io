# [SEA Lab Website](https://sea-lab.space)

## Overview

This is the lab website code that can be maintained collaboratively.

Submit a pull request once you edit the website, and ping Orson to check the content in the lab.

- Get the code with `git clone git@github.com:sea-lab-space/sea-lab-space.github.io.git`. Ask Orson for access if that fails.
- Run every command in this README from the folder that `git clone` creates. `process.sh`, the check scripts, and `hugo` all use paths relative to it.
- Before you push, look at your change in a local build and run the two checks (see [Local Test](#local-test)).

## Coding Practice

- Directly push only if you are confident about your changes.
- Create a Pull Request whenever you are unsure about your edits.
- Always use a Pull Request for changes to `data/research_directions.yaml`. Orson reviews every change to the research directions (see [Categorize a publication](#categorize-pub)).
- Every push to `main` updates the live site a few minutes later (see [Checks and Deploys](#ci)).

## <a name="add-member"></a> Add A New Lab Member

- Go to `content/authors`
- Create a new folder named `firstname-middlename-lastname` (all lowercase) that is consistent with the name that you used for paper publications. If you don't use a middle name, the folder will be simply named `firstname-lastname`.
  - E.g., "Xuhai Xu" will become `xuhai-xu`, "Anind K Dey" will become `anind-k-dey`.
  - Making the folder name consistent with your name in publications (i.e., bib file, more in [add publication](#add-pub) section) will link your page with the papers listed in the [Publication](https://sea-lab.space/publication/) page.
- Copy a template `_index.md` from `content/authors/0-author-template` to the new folder. Fill in with your personal content. Feel free to take a look at others' `md` for reference.
- Set both `authors:` and `slug:` in `_index.md` to the folder name. `slug` controls your page address (`/author/<slug>/`). `authors` is what papers link to. If either differs from the folder, your page and your papers end up in different places.
  - Your display `title` can be anything, e.g. a nickname in quotes or parentheses. It does not affect the address.
  - On papers and in the bib, always write your name exactly as the folder name with spaces (`millie-mengyuan-wu` becomes `Millie Mengyuan Wu`). Other spellings you publish under go in the `Alias` column of `processing/Lab Collaboration Track Record - Person-Pub.csv`, on the row whose `Full Name` is your name written that way. Add a row if there is none. Separate several spellings with a semicolon, as in the row for Xuhai Xu. Spellings separated by commas are ignored without any warning.
  - `scripts/check_author_links.py` checks all of this on pull requests and before every deploy. When it fails, it names the file and the spelling to use.
- Set `user_groups` to `Researchers`. The People page shows only two groups, `Researchers` and `Alumni`. With the template's empty `user_groups`, you get an author page but no card on the People page, and no check warns you.
  ```yaml
  user_groups:
    - Researchers
  ```
- Set `role` to the position shown under your name. Pick one from `data/roles.yaml` and copy it exactly (e.g. `PhD Student`, `Master's Student`, `Research Intern`); the site check fails on anything else. If the lab needs a new role, add it to that file in the same pull request. The People page shuffles each group on every visit, so there is no order to set.
- Delete the `social:` entries you don't use. The template's placeholder links (`https://your-personal-website-link`, `mailto:test@example.org`) show on the People page if you leave them in.
- Add a personal headshot to the new folder. Name it as `avatar`, with the original file extension `[png/jpg/jpeg]`. Please make the photo square for the best visualization on the page. About 800 x 800 pixels is plenty. The site makes the small versions it shows, so a larger file only makes the repository heavier.
- If a folder ever has to be renamed, keep the old address working by listing it under `aliases:` in `_index.md`, as `content/authors/xuhai-xu/_index.md` does:
  ```yaml
  aliases:
    - /author/xuhai-orson-xu/
  ```

## <a name="move-alumni"></a> Move A Member To Alumni

- Open the member's `content/authors/<folder>/_index.md`. Keep the folder name, `slug`, and `authors` as they are, because their papers link to them.
- Change `user_groups` from `Researchers` to `Alumni`.
- Add a `now_at:` line saying where they went, e.g. `now_at: 'Harvard PhD'` or `now_at: "[nuri](https://nurihealth.ai/) (Co-founder)"`. The People page shows it under their role as "Now at ...", so don't write "Now at" yourself. It can include a Markdown link, in quotes.
- Keep `role` as the role they had in the lab.
- If you like, announce it with a Lab News item of `type: people` (see [Add Lab News](#add-news)).

## <a name="add-pub"></a> Add A New Publication

### <a name="add-pub-slack"></a> From Slack
The quickest way to add a new paper. You don't need this repository on your computer.

- In Slack, type `/add-paper`. Or mention `@SEA Lab Website` in a channel it has been invited to, and press the button it replies with.
- Paste the paper's BibTeX entry, a DOI, or an arXiv link. One paper per request.
- Pick its research directions, the main one first. They are described in `data/research_directions.yaml` and under [Categorize a publication](#categorize-pub).
- If you sent a DOI, or BibTeX without an abstract, paste the abstract in the **Abstract** box.
- If the BibTeX has no `month`, pick the month the paper came out in **Month**. The site lists papers newest first and dates a paper without a month January 1, so it would sit below the year's other papers. A month in the BibTeX wins over this box.
- If the paper has its own project website, such as `https://sea-lab.space/MIND/`, paste its full address in **Project website**. The bot writes it as `url_project` (see the next section), so a click on the paper opens that website. Leave the box empty otherwise.
- Press **Send for approval**. The bot sets the citation key, writes lab members' names the way that links to their profiles, and opens a pull request. A website admin gets a card in Slack and approves or declines it. The bot tells you the result, in a direct message or in the thread where you mentioned it. An approved paper is on the site about five minutes later.
- The bot only adds new papers. An award badge, a `featured.png`, a code or dataset link, a project website for a paper that is already listed, or any other fix to a listed paper is done by hand, as described below.
- Setup and upkeep of the bot are in [slack-bot/README.md](slack-bot/README.md).

### List in the [Publication Page](https://sea-lab.space/publication/)
- We use `./sea-lab-publication.bib` to maintain the group bib file. Update the bib file by adding new publications.
- Set each new entry's citation key (the text right after `@inproceedings{` or `@article{`) to `lastname_firstword_year` in lowercase: the last name of the first author, the first word of the title, and the year, e.g. `zou_mind_2026`. The import names the paper's folder after this key, with underscores turned into dashes (`content/publication/zou-mind-2026/`). Capital letters and numbers inside a key are split off with dashes too, so a Zotero key like `kimMDAgentsAdaptiveCollaboration2024` becomes the long folder `kim-md-agents-adaptive-collaboration-2024`. The folder name is the paper's address and what Lab News links to, so don't rename a folder or change a key once the paper is live.
- [Rarely needed] If some of the co-authors in the new publications have multiple names in the record:
  - Update the collaboration sheet in `./processing/Lab Collaboration Track Record - Person-Pub.csv`.
  - Add all name aliases to the `Alias` column, separated by semicolons.
  - It needs the Python environment from [Local Test](#local-test), which has the right libraries (version 2 of bibtexparser does not work with it).
  - Copy the bib to `bak/` first, as the commented lines in `./process.sh` do. Then run `python3 ./processing/bib_post_processing.py`. It rewrites each alias in the bib to the `Full Name`. It also rewrites the whole bib, sorted by citation key, so `git diff` shows changes to almost every entry. Check that the author names you meant to fix are the only real changes. Its long "Names not found in df_author" list is normal.
- Shortcut for one new paper: save its BibTeX entry in a file and run `python3 scripts/add_publication.py paper.bib -d <direction ids, comma-separated>`. It sets the citation key, adds the entry to the bib, creates the paper's folder, and writes its `directions`, which are the steps below. It needs the Python environment from [Local Test](#local-test). Review what it changed, then commit.
- Import the new entries:
  - It needs the import tool, `academic` 0.10.0, the same version the import Action uses. Set it up once as described under [Local Test](#local-test), and activate that Python environment first.
  - Run `bash process.sh`. It runs `academic import ./sea-lab-publication.bib ./content/publication/ --compact`.
  - It prints `WARNING: Skipping creation of ... as it already exists` for every paper already on the site. That is normal. Never add `--overwrite`, even though the message suggests it. It rewrites every existing paper from the bib and deletes `directions`, awards, and everything else added by hand.
  - Run `git status` to see which folders are new.
- **Required:** open the `index.md` in each new folder and add its research directions under `directions:`, as described in [Categorize a publication](#categorize-pub) below. Then run `python3 scripts/check_publication_directions.py` to confirm.
- If you only push the bib change to `main`, the import Action opens a pull request with the new folders instead, on the branch `hugoblox-import-publications`. Add the `directions` to those folders on that branch and merge it soon. If the Action runs again while that pull request is open, because the bib changed on `main` again or someone started it by hand, it rebuilds the branch and the directions pushed there are lost.
- **A paper with its own project website** (such as [sea-lab.space/MIND](https://sea-lab.space/MIND/)): add its address to the paper's `index.md` as `url_project`.
  ```yaml
  url_project: https://sea-lab.space/MIND/
  ```
  - Every click on the paper then opens the project website: its title on the Research and Publication pages, Lab News, and author pages. Its Publication page row gets a **Project Website** button in place of **Details**.
  - The paper's page on this site, `/publication/<folder>/`, forwards to the project website and is left out of search, because the project website is the paper's page. Old links to it keep working.
  - Write the full address, starting with `https://`. The check below fails otherwise, and warns when a project website is listed under `links:` instead.
  - The bib has no field for it, so the import never adds it. Add it by hand.
- A click on any other paper opens the paper itself in a new tab. The site uses the first of these it finds in the paper's `index.md`: `external_link`, the `links` entry named `URL`, `doi`, a `links` entry named `arXiv`, `PDF`, or `Preprint`, and last `url_pdf`. A paper with none of them opens its page on this site instead.
  - The import fills these in from the bib. The bib `doi` becomes `doi:`, and the bib `url` becomes the `links` entry named `URL` (or `url_pdf` when the address ends in `.pdf`). So give every paper a `url` or `doi` in the bib.
  - To add another button, such as code, a dataset, or a video, add an entry under `links:` with its own name. Don't rename the `URL` entry, because that changes where the title goes.
    ```yaml
    links:
      - name: URL
        url: https://doi.org/10.1145/3613904.3642747
      - name: Video
        url: https://vimeo.com/918571832
    ```
- The type filters on the Publication page come from each entry's type and venue. `@article` shows under Journal and `@inproceedings` under Conference. A conference paper whose venue says Extended Abstracts, Adjunct, Workshop, Poster, Late-Breaking, or Doctoral Consortium shows under Workshop & Poster instead. `@misc`, `@unpublished`, and any paper whose venue names arXiv show under Preprint. Anything else shows only under All. To move a paper, fix its entry type or venue (see [Fix a paper that is already on the site](#fix-pub)).

### <a name="categorize-pub"></a> Categorize a publication (required)
Every publication belongs to one or more research directions. The [Research Page](https://sea-lab.space/research/), the direction filters on the [Publication Page](https://sea-lab.space/publication/), and the direction links under Sense, Empower, and Augment on the homepage are built from them.

- The directions are defined in `data/research_directions.yaml`. Read each direction's `definition` there and pick every direction that fits the paper.
- In the paper's `index.md`, list the direction ids under `directions:`, main direction first. Use the `id` values from the YAML, not the titles. A paper can list several, and it shows under each of them.
  ```yaml
  directions:
    - adaptive-interventions
    - personal-health-agents
  ```
- A paper whose main contribution is a new interaction or input technique (a new input modality, gesture, on-body, voice, or gaze interaction) also lists `interaction-techniques`. That direction is a filter on the Publication page only, with no section on the Research page, because it is no longer a focus of the lab.
- Work outside health goes under `beyond-health`. That direction is hidden from the Research page and the filters, but its papers still show on the Publication page under All.
- `selected`, `highlight`, and `highlight_rank` decide what the Research page shows. They are Orson's decisions, so only add them when he asks you to.
  - `selected: true` lists the paper on the Research page when a visitor opens one of its directions.
  - `highlight: <direction id>` also makes the paper a top card in that direction's overview. It must be one of the paper's own `directions`, and a paper can be highlighted in only one direction. A highlighted paper counts as selected.
  - `highlight_rank: <number>` orders the highlight cards, with 1 first. Two papers in the same direction can't share a rank.
  - `pi_site: true` marks the paper for an extra group on Orson's own site, [orsonxu.com](https://orsonxu.com/), after the directions. That group is switched off there, so today the flag changes nothing on either site. It is Orson's decision too. See [Research feed](#research-feed).
- **The 4-card rule:** each direction's overview shows at most 4 highlight cards. If more than 4 papers are highlighted in one direction, only the 4 most recent by `date` show, ordered by `highlight_rank`. Unranked cards come last, newest first. The check below warns when this happens. Never edit a paper's `date` to change the order. Use `highlight_rank` instead.
- [Optional] `authors_display: "First Author et al."` shortens a very long author list in the list and card views. The paper's own page still shows every author, so keep the full list in the bib.
- [Optional] `publication_short: '*ACM CHI*'` gives the short venue name that Research cards show, so a long proceedings name doesn't wrap across the card. The Publication page always shows the full `publication`. The import doesn't add it, so add it by hand to papers on the Research page.
- Research cards show the paper's `featured.png`, and a plain placeholder when there is none. Use a figure from the paper itself, such as its teaser or Figure 1. Make it exactly 4:3 and 1500 to 2000px wide when the source allows, padding with white rather than cutting off content. The site shows it at most 1000px wide, so a larger file only slows the build. The template `tools/size_4x3_formatter.pptx` helps with the size (it lives outside `content/` so it is not published on the site).
- `scripts/check_publication_directions.py` checks all of this on every pull request and again before every deploy. It fails, naming the file and the field, when `directions` is missing or has an unknown id, when a legacy research tag is still present, when `highlight` is not one of the paper's directions, when `highlight_rank` is set without `highlight` or is shared by two papers, when `url_project` is not a full web address, or when a field has the wrong type. It only warns about the 4-card rule, a direction without highlights, a Research page direction without a `number` or `pillars`, a highlighted paper without a featured image, and a project website listed under `links:` instead of `url_project`.
- New folders from the bib-import pull request have no `directions` yet, so they fail the check until someone adds them. This is intended, because every paper needs a direction before it goes live. GitHub does not start checks on a pull request that a workflow opened, so the check first runs there when someone pushes the directions to that pull request's branch. If it is merged without them, the deploy stops at the same check and the live site stays as it was.

#### <a name="propose-direction"></a> Propose a new direction
- Don't add, rename, or remove a direction on your own, and never push such a change straight to `main`.
- Open a pull request that changes `data/research_directions.yaml`, together with the papers that should move to the new direction. `.github/CODEOWNERS` asks Orson to review it. `main` is not protected, so GitHub does not block the merge without his review. Don't merge until he approves.
- Each direction needs an `id` (lowercase words joined by dashes, used in page addresses), a `title`, a `short_title` for the filter chips, a `description` for the Research page, and a `definition` that tells others which papers belong to it. Directions appear in the order they are listed in the file.
- A direction on the Research page also has a `number`, shown in its heading and chips, and `pillars`, the homepage pillars (`sense`, `empower`, `augment`) that list it. A direction can sit under several pillars.
- `research_page: false` makes a direction a Publication page filter only, like `interaction-techniques`. `hidden: true` keeps it off both pages, like `beyond-health`, and its papers still show under All.
- The check fails when a direction is missing one of the five required fields, when two directions share an id, when an id is not lowercase words joined by dashes, or when `pillars` names something other than sense, empower, or augment.
- Some pages repeat the directions in their own words. When a direction is added, renamed, or removed, also update the Research page intro (`content/research/_index.md`, which says "five directions") and the topic lists on the Join Us page (`content/joinus/index.md`), which use the full titles.

### <a name="research-feed"></a> Research feed for orsonxu.com
- The Research section of Orson's own site, [orsonxu.com](https://orsonxu.com/), is drawn from this site, so nothing is typed twice. It shows each direction's four highlight cards and nothing else. A change to one of those papers here, or to which papers they are, shows there after that site's next rebuild. It checks for changes once a day. A paper that drops out of a direction's four cards also leaves his site.
- His site can also list the papers marked `pi_site: true` in a last group after the directions. That group is switched off there (`params.research.showMore` in that site's `hugo.yaml`), so the flag has no effect today. The flag and the list of those papers in the file below are kept, so the group can be switched back on there without a change here.
- The link between the two sites is one generated file, [sea-lab.space/research/feed.json](https://sea-lab.space/research/feed.json). It lists the Research page's directions, each direction's highlight cards in the order the Research page shows them, the papers marked `pi_site: true`, and a record of each of those papers.
- What reaches orsonxu.com from a paper's `index.md` and folder: `title`, `authors`, `date`, `publication`, `publication_short`, `doi`, `links`, `url_project`, `awards`, `directions`, `highlight`, `highlight_rank`, `pi_site`, and `featured.png`. A typo fixed here is fixed there. The file's `url` for a paper is always the paper itself, never its project website. The project website is in `project_site` and, as a **Project Website** button, in `links`.
- Every deploy writes the file from `layouts/_default/research-feed.json`. `content/research-feed.md` only tells Hugo to make it. Neither needs editing when a paper is added.
- orsonxu.com depends on the field names in the file. Adding a field is safe. Before renaming or removing one, read the note at the top of the template.
- A change merged to `main` here reaches orsonxu.com within a day, without a review in that site's repository. Treat the fields listed above with that in mind.

### <a name="add-award"></a> Add an award badge
- Awards are not in the bib. Add them to the paper's `index.md`:
  ```yaml
  awards:
    - "honorable mention award"
  ```
- Use one of the names in `data/awards.yaml`: best paper award, distinguished paper award, best artifact award, honorable mention award, best paper nominee, editor's pick, oral presentation, spotlight. Capital letters don't matter. A name that isn't in that file shows no badge, and nothing warns you, so check the Publication page in a local build.
- For a new kind of award, add an entry to `data/awards.yaml` with a lowercase name, an `icon`, and the `display` text. Use 🏆 for an outright win and 🏅 for an honorable mention or a nomination, as the comment at the top of that file explains.
- The badge shows on the Publication page and on the paper's Research card. To announce the award, also add a Lab News item with `type: award`.

### <a name="fix-pub"></a> Fix a paper that is already on the site
- The import only creates folders for new bib entries. Editing an existing entry in `sea-lab-publication.bib` does not change the site by itself.
- To fix a paper, make the same change in three places: its bib entry, its `index.md` (for example `publication`, `doi`, `date`, or the `URL` entry under `links:`), and its `cite.bib`, which is what the Cite button shows.
- The most common case is a preprint that has been published. In `index.md`, update `publication`, `doi`, and `publication_types` (`paper-conference` for a conference paper, `article-journal` for a journal paper). Also change the `URL` entry under `links:` to the published version (for example `https://doi.org/<new doi>`), or delete it so the new `doi` is used. Otherwise every click on the paper still opens the preprint. Then replace the entry in `cite.bib` with the new bib entry.
- Don't delete the folder and re-import it. You would lose its `directions`, awards, `featured.png`, and everything else added by hand.
- To remove a paper, delete its bib entry and its folder in the same change. If you delete only the folder, the next import puts it back.

## <a name="add-news"></a> Add Lab News
- Lab News lives in `data/news.yaml`. The homepage shows the ten newest items, and the [News page](https://sea-lab.space/news/) shows all of them, grouped by year.
- The quickest way to add an item is from Slack. Type `/add-news`, or mention `@SEA Lab Website` in a channel it has been invited to and press **Add Lab News**. Fill in the text, type, and date, and press **Send for approval**. A website admin approves it from a card in Slack, and the bot tells you the result. An approved item is on the site about five minutes later. The text follows the rules below. A paper has to be on the site before an item can link to it. Changing or removing an item is done by hand. Setup and upkeep of the bot are in [slack-bot/README.md](slack-bot/README.md).
- To add an item by hand, copy an existing entry to the top of the list, below the header comment, and fill in its fields:
  ```yaml
  - date: "2026-11"   # quoted string, "YYYY-MM" or "YYYY-MM-DD"
    type: award       # paper | award | grant | people | teaching | service | talk | press
    text: "Congratulations to [Zhihan](/author/zhihan-jiang/) on being selected as a [UW Rising Star in EECS](https://risingstars.cs.washington.edu/)!"
  ```
- Put links inside `text`, on the words they belong to. The optional `link:` field adds a separate "More" link and is rarely needed.
- New papers follow one pattern so the list is quick to skim: "Excited to share that our paper [Title](/publication/<folder>/) is published in *Venue*!" and then, if you like, one plain sentence on what it found or built. When a lab member other than Orson leads the paper, end with "Congratulations [Name](/author/<folder>/)!" so their name links to their profile. Write venues the way readers know them, such as *ACM CHI 2026* or *ACM IMWUT*.
- `text` is Markdown, one or two sentences. Link people to their profile (`/author/<folder>/`) and papers by their folder (`/publication/<folder>/`), using the folder names. The site turns a paper link into a link to the paper itself, the same place its title goes on the Publication page, and a link to a folder that doesn't exist prints a warning in the build.
- `type` picks the small icon next to the item. Leave `link` empty or out when there is no external page.
- Items are sorted newest first. Items from the same month keep their order in the file, so put the one that should show first higher up. The comment at the top of `data/news.yaml` has the details.
- A misspelled `type` or a malformed date (such as a bare year like 2026, or a month like 2026-13) stops the build. On a pull request, **Build and check the site** catches it (see [Checks and Deploys](#ci)). A direct push to `main` has no such check, and the deploy stops after the change reaches `main`. So build the site locally (see [Local Test](#local-test)) before you push a Lab News change.

## <a name="edit-pages"></a> Edit Other Pages
- **Homepage** (`content/_index.md`): the mission statement on the photo, the Sense, Empower, and Augment pillars on one white card, the Join Us panel, and the "Our Funders" logos. The direction links under each pillar come from `pillars` in `data/research_directions.yaml`, not from this file. Parts of this file are raw HTML. Don't add or remove blank lines inside them, because a blank line ends a raw HTML block in Markdown.
- **Open positions** are written in two places that must say the same thing: the Join Us panel on the homepage (the block with `id: join-us` in `content/_index.md`) and the [Join Us page](https://sea-lab.space/joinus/) (`content/joinus/index.md`). When the number of positions or the PhD start term changes, update both in the same change.
- **Funder logos** are SVG files in `static/uploads/funders/`, shown in the "Our Funders" block of `content/_index.md`. The row's CSS (`.funder-logos` in `assets/scss/custom.scss`) is sized for exactly these seven logos, three institutions and then four companies, so no logo sits alone on a line at any screen width. Adding or removing a logo needs that CSS changed too. Open a pull request and check the row at phone, tablet, and desktop widths.
- **Research page**: the intro is the first block of `content/research/_index.md`. The rest is built from `data/research_directions.yaml` and each paper's `directions`.
- **People page**: the groups are set in `content/people/index.md`.

## Site-wide Look (rarely changed)
- Tab icon: `assets/media/icon.png`, a square PNG at least 512 x 512. The theme makes the small icon sizes from it.
- Link preview image: `assets/media/sharing.png` (1200 x 630). It is shown when a page without its own featured image is shared on social media.
- Top bar logo: `assets/media/logo.png`.
- Font: `appearance.font` in `config/_default/params.yaml` names a font pack in `data/fonts/`. `Instrument Sans` loads `data/fonts/instrument_sans.toml`. To change the font, add a pack there and change that name.
- Footer: the address and links are in `layouts/partials/site_footer.html`. The copyright year and the "Latest Update" date fill in by themselves on every deploy, so don't edit them by hand.

## <a name="seo"></a> Search and AI Discoverability
How search engines and AI assistants (Google, Bing, ChatGPT, Claude, Perplexity, Gemini) find the lab and describe it. Nothing here needs upkeep when you add a paper, a person, or news. It is all built from the same files as the pages, so the pages and what machines read cannot drift apart.

- **Who the lab is** lives in one file, `data/site_entity.yaml`: the lab's name and description, the department and Columbia, the PI, and the lab's own accounts. Every page's structured data, the homepage's search title and description, and `/llms.txt` read it. Change a fact there, not in a template. State only what the site shows or an official record confirms.
- **Structured data** is the JSON-LD block in each page's `<head>`, built by `layouts/partials/jsonld/main.html` with the helpers in `layouts/partials/seo/`. The homepage describes the lab. Each member profile describes the person. Each paper page describes the paper: every author, the venue, the year, the DOI, the abstract, and its research directions. Each direction page describes the direction and lists its papers.
- **Identifiers**: the lab is `https://sea-lab.space/#organization`, and the PI is `https://orsonxu.com/#person`, the name his own site gives him, so both sites describe one person. Members are `<profile address>#person`, papers `<paper page address>#article`, directions `<direction page address>#topic`. Other pages point to these, so don't change them.
- **Titles and descriptions**: every page gets its own without anyone writing one. `layouts/partials/seo/description.html` says where each comes from (a paper's is the start of its abstract). To write one by hand, add `description:` to the page's front matter. The homepage's search title is `home_title` in `data/site_entity.yaml`. Don't add keyword lists: search engines ignore them.
- **Which pages search engines should list** is decided in one place, `layouts/partials/seo/indexable.html`. Listed: the main pages, every paper, every member profile, and every direction page. Not listed (marked `noindex`): the page of a paper that has a project website (it forwards there), the page the theme makes for every outside co-author, about 830 near-empty pages, and its tag and category lists. `sitemap.xml` (`layouts/sitemap.xml`) holds exactly the listed pages, each with the date it last changed in git. To keep a page out of search, add `noindex: true` to its front matter.
- **Paper pages** (`/publication/<folder>/`, `layouts/publication/single.html`) are the site's page for a paper that has no project website of its own. The page shows the title, authors, and buttons, then the paper's type, venue, research directions, and any award, and then the abstract, so a reader sees where the work was published before reading it. A paper's title on the Publications and Research pages still opens the paper itself. The **Details** button on each Publications row opens this page, which is how search engines reach it. To add code or a dataset, add a link named `Code` or `Dataset` under `links:` in the paper's `index.md`. It then shows as a button, as a row on the paper page, on the direction page, and in the structured data. Text written below the front matter shows on the paper page, below the abstract, so that is the place for a longer description.
- **A paper with a project website** (`url_project`, see [Add A New Publication](#add-pub)) has no page here: its address forwards to the project website (`layouts/partials/hooks/head-start/forward-to-project-site.html`), names it as the canonical address, and is marked `noindex`, so search engines list the project website instead. The paper keeps its identifier, `<paper page address>#article`, and every link on this site, `/llms.txt`, and the structured data point to the project website. `layouts/partials/functions/project_site.html` is the one place that reads `url_project`.
- **Direction pages** (`/research/<id>/`, `layouts/research/single.html`): one for each direction on the Research page, with its description, highlight cards, every paper, the lab members who wrote them, and their code and data links. Each is a small file in `content/research/` holding `title` and `direction`. When a direction is added or renamed in `data/research_directions.yaml`, add or rename its file and keep the two titles the same.
- **Crawlers**: `layouts/robots.txt` lets everyone read everything, as the site always has. It names search engines, AI search crawlers, and AI training crawlers in separate groups, so a later choice, such as opting out of AI training only, is a one-line edit that leaves search alone. Shutting out `OAI-SearchBot`, `Claude-SearchBot`, or `PerplexityBot` removes the lab from that assistant's search answers. Talk to Orson before changing this file.
- **`/llms.txt`** (`layouts/index.llms.txt`) is a plain-text summary of the lab for AI assistants, built from the same data. No search engine or AI company has said it uses such a file, so treat it as a convenience, not a way to rank.
- **Project sites** such as `sea-lab.space/MIND/` live in their own repositories, or in `static/` here (`static/time2stop/`, `static/beyond-the-clinic/`). List each under `external_pages` in `data/site_entity.yaml` so it is in the sitemap, and give its paper `url_project`. Its title and description are set in its own files. Don't link a project site back to its paper's page here, because that page forwards to the project site; link the lab's [Publication page](https://sea-lab.space/publication/) instead.
- **Page dates** in the sitemap come from git (`enableGitInfo` in `config/_default/hugo.yaml`). Both workflows that build the site fetch the full history (`fetch-depth: 0`) for this. Without it, every page would claim to have changed on the day of the deploy.
- **The check**: `python3 scripts/check_seo.py` reads a finished build and fails on the problems listed at the top of that file, such as a page missing from the sitemap, two pages with one title, broken structured data, or a paper page that nothing links to. Run it after `hugo --minify`. It also runs on every pull request (see [Checks and Deploys](#ci)).
- **Accounts, not code**: Google Search Console and Bing Webmaster Tools show how the site is indexed. If one asks for a verification file, put it in `static/`.

## <a name="ci"></a> Checks and Deploys
- **Deploy website to GitHub Pages** (`.github/workflows/publish.yaml`) runs on every push to `main`. It runs both check scripts, builds the site with Hugo 0.126.3, and publishes it. If any step fails, the live site stays as it was. After you push or merge, open the Actions tab on GitHub and make sure the run is green.
- **Check author links** (`.github/workflows/check-author-links.yml`) runs on a pull request that changes `content/authors/`, `content/publication/`, `data/research_directions.yaml`, `sea-lab-publication.bib`, `processing/`, or the two check scripts. It runs the two check scripts but does not build the site.
- **Build and check the site** (`.github/workflows/check-site.yml`) runs on every pull request. It runs the two check scripts, builds the site with the same Hugo version as the deploy, and runs `scripts/check_seo.py` on the built pages (see [Search and AI Discoverability](#seo)). It publishes nothing. The deploy itself does not run `check_seo.py`.
- **Import Publications From Bibtex** (`.github/workflows/import-publications.yml`) runs when `sea-lab-publication.bib` changes on `main`, or by hand from the Actions tab. It opens a pull request with folders for the new entries.
- **Slack bot - propose a publication** (`.github/workflows/slack-add-publication.yml`), **Slack bot - propose a Lab News item** (`.github/workflows/slack-add-news.yml`), and **Slack bot - approve or decline a request** (`.github/workflows/slack-publication-decision.yml`) are started by the lab's Slack bot (see [From Slack](#add-pub-slack) and [Add Lab News](#add-news)). The first two open a pull request for a new paper or a new Lab News item. The third merges it when a website admin approves in Slack, and then starts the deploy itself.
- Only the Slack bot workflows need settings: the secret `SLACK_BOT_TOKEN` and the variable `SLACK_ADMIN_CHANNEL` (see [slack-bot/README.md](slack-bot/README.md)). In the repository settings, Pages must stay set to deploy from GitHub Actions, and Actions must stay allowed to create pull requests.

## Credits

The photo behind the homepage overview (`assets/media/hero-grand-central.webp`) is [Busy Grand Central Terminal by Branden Skeli on Unsplash](https://unsplash.com/photos/busy-grand-central-terminal-with-people-walking-around-KAT0Qy8LmiI), free to use under the [Unsplash License](https://unsplash.com/license). Its top 11% is cropped off and it is toned to the lab's blues. To swap it, put the new file in `assets/media/` and change `filename` under `background` in `content/_index.md`. The navy wash over it, the white statement, the card, and how the photo sits on phones are set under `.sea-hero` in `assets/scss/custom.scss`.

Our website is based on the following templates and tools:
- [Hugo Research Group template](https://github.com/HugoBlox/theme-research-group), which this site started from.
- [Hugo Blox Builder](https://github.com/HugoBlox/hugo-blox-builder/tree/41bd113535e815487ba69ad3c10aa8c03df91508/modules/blox-bootstrap), the Bootstrap 5 theme module. `go.mod` pins it to this May 2024 commit, and the site replaces many of its templates. Don't update it (for example with `hugo mod get -u`). The docs on [hugoblox.com](https://hugoblox.com) now describe a newer Hugo Blox, so some of their steps don't apply here.

## <a name="local-test"></a> Local Test

- Install Git and Go. On a Mac: `brew install git go`. Hugo uses Go to download the site theme the first time you build.
- Install Hugo **0.126.3 extended**, the exact version the live site uses (pinned in `.github/workflows/publish.yaml`). Newer Hugo, such as the one `brew install hugo` or the Hugo Blox install page gives you, cannot build this site. It stops with an error that ends in `can't evaluate field GoogleAnalytics`. You don't need Node or the `hugoblox` command.
  - On a Mac, in Terminal:
    ```bash
    curl -LO https://github.com/gohugoio/hugo/releases/download/v0.126.3/hugo_extended_0.126.3_darwin-universal.tar.gz
    tar -xzf hugo_extended_0.126.3_darwin-universal.tar.gz hugo
    sudo mkdir -p /usr/local/bin
    sudo mv hugo /usr/local/bin/
    ```
    Downloading with `curl` avoids the macOS message that "hugo" could not be verified. If you downloaded the file in a browser instead, run `xattr -d com.apple.quarantine hugo` before moving it.
  - On Windows or Linux, download `hugo_extended_0.126.3_windows-amd64.zip` or `hugo_extended_0.126.3_linux-amd64.tar.gz` from the [Hugo 0.126.3 release page](https://github.com/gohugoio/hugo/releases/tag/v0.126.3), unpack it, and put `hugo` (or `hugo.exe`) in a folder on your PATH.
  - Run `hugo version`. It must start with `hugo v0.126.3` and include `extended`. If it shows another version, a second Hugo comes first on your PATH. Remove it (on a Mac, `brew uninstall hugo`) or run this one by its full path, `/usr/local/bin/hugo`.
- Run `hugo server -D` and open http://localhost:1313/ to check your change. It rebuilds each time you save a file. Stop it with Ctrl+C.
- Read the terminal after each save. An ERROR line stops the build, and the same error stops the deploy, so fix it before you push. A WARN line about a `/publication/...` link means a link points to a paper folder that doesn't exist.
- Set up Python once, for the checks and the publication import. Use Python 3.11.5 or newer in a virtual environment. The Python that comes with macOS (3.9) is too old for the import tool, and Homebrew's Python refuses `pip install` outside a virtual environment.
  ```bash
  brew install python    # on a Mac, if you don't have Python 3.11.5 or newer
  python3 -m venv ~/.venvs/sea-lab
  source ~/.venvs/sea-lab/bin/activate
  python3 -m pip install pyyaml academic==0.10.0 pandas "bibtexparser<2"
  ```
  In each new terminal, run `source ~/.venvs/sea-lab/bin/activate` again before the commands in this README. The environment lives outside the repository, so it never shows up in `git status`.
- Before you push, run `python3 scripts/check_author_links.py` and `python3 scripts/check_publication_directions.py` with that environment active. Both must pass. They run again on pull requests and before every deploy.
- After a change to a template, to `data/site_entity.yaml`, or to anything in [Search and AI Discoverability](#seo), also run `hugo --minify` and then `python3 scripts/check_seo.py`. It must end with `0 errors`. The build goes to `public/`, which git ignores.
