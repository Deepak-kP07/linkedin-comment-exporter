# LinkedIn Comment Exporter

A Chrome extension (Manifest V3) that exports everyone who commented on a LinkedIn post, along with their comments, to **CSV, Excel or JSON**. It can also add each commenter's **profile details** (current company, full work experience, education, skills, languages, location), their **contact info** (email, phone, websites, where LinkedIn shows it to you), and look up their **work email** through Hunter.io with your own API key.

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
4. Optionally open **Columns to export** (collapsed by default) to choose columns. The most useful ones are ticked to start with: name, headline, profile link, comment, current company and job title, experience, education, skills, location, and the email and phone columns. Tick or untick single columns or whole groups, or use **Recommended**, **Select all** and **Clear all**. Your choice is saved and used for every download, including auto-download and downloads from **History**. The **Preview** table shows the latest rows with exactly the selected columns. Scroll sideways to see them all.
5. Choose the **Rows** options above the Download button:
   - **One row per person** (on by default): someone who commented several times, often the post author replying to everyone, appears once. Their comments are combined in **Comment Text**, and **Comment Count** says how many there were. The other comment columns come from their first top-level comment.
   - **Leave out the post author**: removes the author's own comments and replies.
   - **Leave out replies**: keeps only top-level comments.
6. Click **Download**, or turn on auto-download in **Settings**.

Unfinished exports can be resumed from the **History** tab, which keeps the last 100 exports.

Accepted links:
- `https://www.linkedin.com/posts/<author>_<words>-activity-<id>-<hash>/`
- `https://www.linkedin.com/feed/update/urn:li:activity:<id>/` (also `ugcPost` and `share`)
- a bare activity id or a `urn:li:activity:<id>` URN

## Settings

| Setting | Default | Notes |
|---|---|---|
| File type | CSV | CSV (UTF-8 with BOM, opens in Excel), Excel `.xlsx`, or JSON |
| Auto-download | on | Downloads the file when an export finishes |
| Split download | off | Also downloads one file per 1,000 rows |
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
  - The post's socialDetail URN is found from `feed/updatesV2`, then from the post's HTML if that fails, and is built from the id as a last resort.
  - Comments come from `voyager/api/graphql` (`voyagerSocialDashComments`).
  - Profiles come from `identity/dash/profiles`, contact info from `identity/profiles/<id>/profileContactInfo`, and company websites from `organization/companies`.
- `src/lib/parse.js` turns API responses into flat records. It has no Chrome dependencies.
- `src/lib/export.js` maps records to columns and writes CSV, JSON or XLSX (via the vendored SheetJS file in `vendor/`). CSV cells are protected against formula injection.
- `src/lib/storage.js` holds settings, the email finder config, and history in `chrome.storage.local`.
- `src/lib/emailFinder.js` is the Hunter.io client.

Errors on a single row, such as a profile that won't load, are recorded in that row and the export continues. Rate limits (429), blocks (403/999), a logged-out session, or Hunter credit or key problems **pause** the export so you can resume it later.

## Tests

```bash
npm test
```

The tests run the real modules in Node against a mocked `chrome` API and mocked LinkedIn/Hunter responses. They cover:
- link, response, profile and contact-info parsing
- CSV output
- history storage
- two full export jobs, one with profile, contact-info and email enrichment

## Troubleshooting

- **"LinkedIn returned no comment data"**: LinkedIn has probably changed its GraphQL query ID. To update it:
  1. Open any post on linkedin.com and open DevTools → Network.
  2. Scroll the comments and filter for `voyagerSocialDashComments`.
  3. Copy the `queryId=` value into **Settings → Advanced → Comments query ID**.
- **Profile Error column filled**: some profiles are private or out of network, or the profile decoration ID is outdated. You can update it in the same place.
- **429 / 999 errors**: LinkedIn is rate-limiting you. Wait, increase the delays, then **Resume**.

## Notes

Automated collection from LinkedIn is against LinkedIn's User Agreement and can get an account restricted. Keep the delays sensible, export only what you need, and handle people's personal data (especially emails) in line with GDPR and other privacy laws that apply to you.
