# Where the jobs come from

[Backend guide](Common.md) · [Job data model](data-model.md) · [AWS checks](infra.md)

Check `crawler/config/sources/` to see which sources the crawler is configured to read. The project includes Jobly and three types of direct employer feed. Jobly is a job board. Greenhouse, Lever and Teamtailor host employers’ own recruitment listings.

The employer list below records what the team checked on **12 November 2026**. It helps explain the choice of feeds. It doesn’t tell you which companies are enabled today or how many roles are open now.

## Reading a direct feed

| Platform | Feed format | Where to look |
| --- | --- | --- |
| Greenhouse | JSON | [Job Board API](https://developers.greenhouse.io/job-board.html) · `boards-api.greenhouse.io/v1/boards/{token}/jobs` |
| Lever | JSON | [Postings API](https://github.com/lever/postings-api) · `api.lever.co/v0/postings/{slug}?mode=json` |
| Teamtailor | RSS | [RSS guide](https://support.teamtailor.com/en/articles/11171756-rss-feed-how-to-guide) · `/jobs.rss` on the employer’s career site |

For Greenhouse and Lever, check which host serves the board. The EU hosts are `boards-api.eu.greenhouse.io` and `api.eu.lever.co`. A custom careers page can still use one of these feeds. For example, Supermetrics uses the board token `supermetricsoy`.

## Employer snapshot

Click a company to open its careers site or use the feed link to inspect its data. “All” counts the feed entries at the time of the check. “Finland” counts Finnish roles after excluding open applications. A job that covers several cities counts once.

| Employer | Sector | Feed | Finnish locations | All | Finland |
| --- | --- | --- | --- | ---: | ---: |
| [Wolt](https://careers.wolt.com) | Food tech | [Greenhouse](https://boards-api.greenhouse.io/v1/boards/wolt/jobs) | Helsinki | 50 | 3 |
| [Smartly.io](https://www.smartly.io/careers) | AdTech | [Greenhouse](https://boards-api.greenhouse.io/v1/boards/smartlyio/jobs) | Helsinki | 68 | 18 |
| [Solita](https://www.solita.fi/en/open-positions/) | Consulting | [Greenhouse](https://boards-api.greenhouse.io/v1/boards/solita/jobs) | Helsinki, Lahti, Oulu, Tampere, Turku | 63 | 16 |
| [RELEX Solutions](https://www.relexsolutions.com/careers/) | Supply chain | [Greenhouse](https://boards-api.greenhouse.io/v1/boards/relex/jobs) | Helsinki | 38 | 7 |
| [Supermetrics](https://supermetrics.com/careers) | SaaS | [Greenhouse](https://boards-api.greenhouse.io/v1/boards/supermetricsoy/jobs) | Helsinki | 9 | 4 |
| [Oura](https://ouraring.com/careers) | Health tech | [Greenhouse](https://boards-api.greenhouse.io/v1/boards/oura/jobs) | Helsinki, Oulu | 95 | 5 |
| [Alif Semiconductor](https://www.alifsemi.com/company/careers/) | Hardware / R&D | [Lever](https://api.lever.co/v0/postings/alifsemi?mode=json) | Oulu | 11 | 6 |
| [The Upright Project](https://www.uprightproject.com/careers) | Impact tech | [Lever](https://api.lever.co/v0/postings/uprightproject?mode=json) | Helsinki | 3 | 2 |
| [Futurice](https://careers.futurice.com) | Consulting | [Teamtailor](https://careers.futurice.com/jobs.rss) | Helsinki, Tampere | 9 | 6 |
| [Visma Finland](https://vismafinland.teamtailor.com) | Software / SaaS | [Teamtailor](https://vismafinland.teamtailor.com/jobs.rss) | Helsinki, Lappeenranta, Turku | 3 | 3 |
| [Huawei Finland R&D](https://huaweifinlandrnd.teamtailor.com) | R&D | [Teamtailor](https://huaweifinlandrnd.teamtailor.com/jobs.rss) | Helsinki, Tampere | 15 | 15 |
| [Codento](https://codento.teamtailor.com) | Consulting | [Teamtailor](https://codento.teamtailor.com/jobs.rss) | Helsinki | 10 | 2 |
| [Vincit](https://vincitoyj.teamtailor.com) | Consulting | [Teamtailor](https://vincitoyj.teamtailor.com/jobs.rss) | Helsinki, Jyväskylä, Kuopio, Oulu, Tampere, Turku | 6 | 5 |
| [Siili Solutions](https://siili.teamtailor.com) | Consulting / AI | [Teamtailor](https://siili.teamtailor.com/jobs.rss) | Helsinki, Joensuu, Jyväskylä, Kuopio, Oulu, Seinäjoki, Tampere | 6 | 5 |
| [Eficode](https://career.eficode.com) | DevOps / consulting | [Teamtailor](https://career.eficode.com/jobs.rss) | Helsinki, Tampere | 8 | 1 |

For an Oulu example, start with Alif Semiconductor. Its board also included positions outside Finland. An employer’s Finnish office alone doesn’t tell you where a particular job is based. Huawei’s R&D feed is separate from its Finnish commercial board.

## Mapping notes

| Source | ID and location | Things to watch |
| --- | --- | --- |
| Greenhouse | Use `id` and check `location.name`. | Request `content=true` for descriptions. Decode HTML entities before stripping tags. |
| Lever | Use `id` and check `categories.location`. | Convert Unix milliseconds to UTC timestamps. |
| Teamtailor | Use the numeric posting ID from the job URL. | Parse the RSS entry and check its location. Skip general open applications. |
| Jobly | Follow the Jobly adapter and its source configuration. | Keep the original URL and handle missing descriptions. |

Keep only Finnish roles. Preserve the employer’s name when available and always link to the original posting. Use the [source and external ID](data-model.md) together when updating an existing job.

## When a job disappears

If a closed job still appears, check whether the crawler received a complete feed and whether the scheduled run uses `--deactivate-missing`. The AWS configuration at commit `c67f134` omitted that flag. A partial response or failed request alone is poor evidence that every missing job has closed.

The job list includes active and inactive jobs by default. Use `is_active=true` for listings marked active. Matches only list active jobs, and the user’s saved jobs remain available after closure.

## Checking a new employer

1. Check the employer’s public feed, its current usage terms and its crawler rules. Stick to approved feeds for direct employer imports. Skip private routes and general career-page scraping.
2. Check one response for stable IDs, usable original links and locations. Keep the direct-feed limit of one request per source per crawl and only a few crawls per day.
3. Record the date, total entries and Finnish roles. If an employer asks us to stop, remove the source.

To repeat the project’s feed check, run this from the repository root in PowerShell. Keep the generated `source-check.csv` out of Git.

```powershell
.\scripts\check-sources.ps1
```

<details>
<summary>Other employers considered in November 2026</summary>

| Companies | Finding at the time |
| --- | --- |
| Reaktor, Gofore, Supercell | Custom career sites without a matching direct feed. |
| Aiven | The `aiven36` board returned 404 on the US host. The EU host did not resolve during the check. |
| Sievo, ICEYE | The team couldn’t identify a usable public feed. |
| Nokia, Nordea, OP Financial Group | Oracle HCM or SAP SuccessFactors integrations outside the three supported direct-feed types. |
| Swappie | The Teamtailor feed had no jobs in Finland at the time. |
| Varjo, Polar, Suunto | WHR, a custom portal and CatsOne, respectively. |
| Hoxhunt | The [Ashby feed](https://api.ashbyhq.com/posting-api/job-board/hoxhunt) was a candidate for a later check. |

</details>
