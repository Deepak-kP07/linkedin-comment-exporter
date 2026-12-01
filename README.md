# LinkedIn Comment Exporter

A Chrome extension (Manifest V3) that exports everyone who commented on a LinkedIn post, along with their comments, to **CSV, Excel or JSON**. It can also export **a person's posts** with their reactions, comments and reposts, and then the comments on all of those posts in one file. It can also add each commenter's **profile details** (current company, full work experience, education, skills, languages, location), their **contact info** (email, phone, websites, where LinkedIn shows it to you), and look up their **work email** through Hunter.io with your own API key.

It's plain JavaScript with no build step and no backend: everything runs in your browser using your own LinkedIn login.

## Install (unpacked)

1. Open `chrome://extensions` (or Chrome menu → **Extensions** → **Manage extensions**) and turn on **Developer mode** (top right).

   ![Chrome menu open with Extensions → Manage extensions highlighted](docs/screenshots/1-open-manage-extensions.png)
   ![chrome://extensions page with the Developer mode toggle switched on](docs/screenshots/2-developer-mode.png)

2. Click **Load unpacked** and select this `linkedin-comment-exporter/` folder.

   ![LinkedIn Comment Exporter 1.0.0 listed on the extensions page after loading it unpacked](docs/screenshots/3-extension-loaded.png)

3. Pin the extension and log in to linkedin.com in the same browser.

   ![Chrome's extensions menu on linkedin.com with the pin button next to LinkedIn Comment Exporter](docs/screenshots/4-pin-extension.png)
   ![The extension popup open over the LinkedIn feed, showing the Export tab](docs/screenshots/5-popup.png)

## Use

1. Open a LinkedIn post (or copy its link) and click the extension icon. If the current tab is a post, its link is filled in for you.
2. Choose the sort order, the maximum number of comments, and optionally **Include profile details**, **Include contact info** and **Find work emails**.
3. Click **Export comments**. A dashboard tab opens and shows progress. Keep that tab open while the export runs.
4. Optionally open **Columns to export** (collapsed by default) to choose columns. The most useful ones are ticked to start with: name, headline, profile link, comment, current company and job title, experience, education, skills, location, and the email and phone columns. Tick or untick single columns or whole groups, or use **Recommended**, **Select all** and **Clear all**. Your choice is saved and used for every download, including downloads from **History**. The **Preview** table shows the latest rows with exactly the selected columns. Scroll sideways to see them all.
5. Choose the **Rows** options above the Download button:
   - **One row per person** (on by default): someone who commented several times, often the post author replying to everyone, appears once. Their comments are combined in **Comment Text**, and **Comment Count** says how many there were. The other comment columns come from their first top-level comment.
   - **Leave out the post author**: removes the author's own comments and replies.
   - **Leave out replies**: keeps only top-level comments.
6. Click **Download**. Nothing downloads automatically. The same button is also at the bottom of **Columns to export** and next to **Preview**, so you can download right after picking columns.

Times (**Comment Time**, **Posted At**) are in your computer's time zone, as `2026-11-28 09:45`, which Excel and Google Sheets read as a date and time.

Unfinished exports can be resumed from the **History** tab, which keeps the last 100 exports.

### Export a person's posts

1. Open the person's profile (`linkedin.com/in/...`) and click the extension icon. The popup switches to **Posts by a person** and fills in the profile link. You can also switch at the top of the Export tab and paste a link.
2. Choose **Max posts to export** (newest first) and click **Export posts**. LinkedIn returns about 20 posts per request, so 100 posts takes about 5 requests plus your delay settings.
3. On the export page, **Leave out plain reposts** removes posts they only reposted. Quote reposts, where they added their own text, are kept.
4. To get the people who engaged, use **Export comments from these posts** on the same page once the posts export has finished or is paused. Choose the sort order, the maximum comments **per post**, and optionally profile details, contact info and work emails. A new export collects the comments on each post one after another into one file, with **Post Url**, **Post Text** and **Posted At** columns showing which post each comment was on. Posts without comments are skipped. **One row per person** then combines everyone's comments across all the posts.

Each post row has:
- **Post:** Post Url, Posted At, Post Text, Hashtags, Mentions, Post ID, Share Url
- **Type & media:** Post Type (Original / Quote repost / Repost / Liked / Commented), Media Type (Text, Image, Video, Document, Article / link, Poll, …), Media Url, Link Url, Link Title, Original Author, Original Author Link, Original Post Url
- **Engagement:** Total Engagement (reactions + comments + reposts), Reactions, Comments, Reposts, reactions by type (Likes, Celebrates, Supports, Loves, Insightfuls, Funnies), Video Views, Impressions
- **Author:** Author Name, Author Headline, Author Profile Link

**Reach and impressions aren't public.** LinkedIn shows them only to the post's author, and this feed doesn't include them even then, so **Impressions** and **Video Views** are usually empty. For Repost, Liked and Commented rows, the numbers are the original post's. **Posted At** comes from the post's ID, which contains its creation time. For a plain repost that may be the original post's time. Company pages aren't supported yet.

Accepted profile links: `https://www.linkedin.com/in/<name>/` (any sub-page, such as `/recent-activity/all/`, works too) and `https://www.linkedin.com/in/ACoAA…` internal ids.

Accepted links:
- `https://www.linkedin.com/posts/<author>_<words>-activity-<id>-<hash>/`
- `https://www.linkedin.com/feed/update/urn:li:activity:<id>/` (also `ugcPost` and `share`)
- a bare activity id or a `urn:li:activity:<id>` URN

## Settings

| Setting | Default | Notes |
|---|---|---|
| File type | CSV | CSV (UTF-8 with BOM, opens in Excel), Excel `.xlsx`, or JSON |
| Delay between requests | 5–12 s | A random delay between LinkedIn requests |
| Long break | 2 min every 20 requests | Helps avoid LinkedIn rate limits |
| Comments query ID | built in | See **Troubleshooting** |
| Email finder delay | 2 s | Extra wait between Hunter lookups |

## Exported columns

- **Always included:** Public Identifier, Profile Link, Profile ID, Sales Nav Link, Commenter Type, First/Last/Full Name, Subtitle, Picture URL, Open To Work, Degree, Comment Url, Comment Text, Comment Count, Like Count, Reply Count, Is Reply, Is Author, Is Pinned, Comment Time.
- **With profile details:** Headline, Company Name, Job Title, Employment Type, Company Industry, Company Location, Job Date Range, Years Of Experience, Company Employee Count, Company ID / Universal Name / URL, School Name, Degree Name, Field Of Study, Education Date, **Experience** (every position, one per line), **Previous Companies**, **All Education**, Industry Name, Summary, Skills, Certifications, Projects, Languages, Honors & Awards, Volunteer Experience, Publications, GEO Location / Country, Preferred Country / Language Code, Birth Date, Is Creator / Influencer / Premium, Profile Error.
- **With contact info:** LinkedIn Email, Phone, Websites, Twitter, Address, Connected On, Contact Error.
- **With email finder:** Email Found, Work Email, Email Score, Verify Status (deliverable / risky / undeliverable / unknown), Company Domain.
- **With contact info or email finder:** Best Email (the LinkedIn email if there is one, otherwise the Hunter email) and Email Source.

The current job is the first position with no end date. Years Of Experience runs from the earliest position's start to today, so career gaps are counted in it.

### What contact info you'll actually get

LinkedIn shows contact details only when the person shares them **with you**. Phone, address and usually email are visible only to **1st-degree connections**, and only if the person filled them in. For most 2nd/3rd-degree commenters these columns will be empty. For work emails of people you aren't connected to, use the Hunter.io email finder.

## How it works

```
popup (src/popup)            dashboard tab (src/dashboard)
 ├─ validates the link        └─ ExportJob loop (job.js)
 ├─ creates a job in storage       1. resolve the post's socialDetail URN
 └─ opens dashboard?job=<id>       2. fetch 10 comments per page (GraphQL)
                                   3. per row: profile → contact info → company site → Hunter
                                   4. random delay / long break, then repeat
                                   5. save progress to chrome.storage
```

- `src/lib/linkedin.js` calls LinkedIn's internal "voyager" API with your session cookies. The CSRF token is your `JSESSIONID` cookie.
  - For a posts export, the profile is looked up with `identity/dash/profiles` to get its internal URN, then its posts come from `identity/profileUpdatesV2` (`q=memberShareFeed`), 20 per page, following LinkedIn's `paginationToken`.
  - A comments export made from a posts export reuses each post's socialDetail URN from the posts export, so it skips the "find post" step.
  - The post's socialDetail URN is found from `feed/updatesV2`, then from the post's HTML if that fails, and is built from the id as a last resort.
  - Comments come from `voyager/api/graphql` (`voyagerSocialDashComments`).
  - Profiles come from `identity/dash/profiles`, contact info from `identity/profiles/<id>/profileContactInfo`, and company websites from `organization/companies`.
- `src/lib/parse.js` turns API responses into flat records. It has no Chrome dependencies.
- `src/lib/export.js` maps records to columns and writes CSV, JSON or XLSX (via the vendored SheetJS file in `vendor/`). CSV cells are protected against formula injection.
- `src/lib/storage.js` holds settings, the email finder config, and history in `chrome.storage.local`.
- `src/lib/emailFinder.js` is the Hunter.io client.

`src/dashboard/job.js` has two job types: comments (`ExportJob`, one or many posts in `meta.sources`) and posts (`PostsJob`). `src/lib/profileUrl.js` parses profile links.

Errors on a single row, such as a profile that won't load, are recorded in that row and the export continues. Rate limits (429), blocks (403/999), a logged-out session, or Hunter credit or key problems **pause** the export so you can resume it later.

## Tests

```bash
npm test
```

The tests run the real modules in Node against a mocked `chrome` API and mocked LinkedIn/Hunter responses. They cover:
- link, response, profile and contact-info parsing
- profile-link parsing, and posts parsing in both of LinkedIn's response shapes (originals, plain and quote reposts, media, reaction types)
- CSV output and the posts columns
- history storage
- two full comment export jobs, one with profile, contact-info and email enrichment
- a full posts export across several pages, and a comments export across several posts

## Troubleshooting

- **"LinkedIn returned no comment data"**: LinkedIn has probably changed its GraphQL query ID. To update it:
  1. Open any post on linkedin.com and open DevTools → Network.
  2. Scroll the comments and filter for `voyagerSocialDashComments`.
  3. Copy the `queryId=` value into **Settings → Advanced → Comments query ID**.
- **Profile Error column filled**: some profiles are private or out of network, or the profile decoration ID is outdated. You can update it in the same place.
- **429 / 999 errors**: LinkedIn is rate-limiting you. Wait, increase the delays, then **Resume**.
- **"LinkedIn returned no post data for this profile"** or a posts export that stops after one page: LinkedIn may have changed its profile feed. Open the profile's **Activity → Posts** on linkedin.com with DevTools → Network open, filter for `profileUpdatesV2` (or `ProfileUpdates`), and open an issue with that request's URL and response.

## Notes

Automated collection from LinkedIn is against LinkedIn's User Agreement and can get an account restricted. Keep the delays sensible, export only what you need, and handle people's personal data (especially emails) in line with GDPR and other privacy laws that apply to you.
