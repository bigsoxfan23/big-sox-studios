# The Sock Drawer

The studio's weekly email. **Status: built and tested locally. Not deployed.**

| Part | Job | Resend key |
| --- | --- | --- |
| `signup.mjs`, public | The sign-up form and confirm button | Sends only, from `news.bigsoxstudios.com` only |
| `keeper.mjs`, private, no web address | Adds confirmed subscribers and sends the weekly issue | Full access |

## Privacy

- Confirmed addresses are kept only in Resend. Nothing in this repository, Notion, an AI
  chat or a log may contain one. Tests use invented addresses.
- Cloudflare stores scrambled fingerprints, not addresses. An unconfirmed address travels
  encrypted inside its own confirmation link, which works once and for 48 hours.
- Resend's delivery log also shows the address each confirmation email went to.

## Sending

On Thursday at 9 AM Central the keeper reads `/newsletter/feed.json` from the site and sends
the issue whose `sendOn` is that day. Merging the issue is Greg's approval. No AI runs
at that point. With no issue, it sends a pre-approved quiet-week note, and it skips the
second of two quiet weeks in a row. If anything looks wrong, nothing goes out. An unclear
answer from Resend while sending counts as sent, so an issue can never go out twice.

## Writing an issue

Add one file to `src/content/newsletter/`, named `YYYY-MM-DD-short-name.md`, where the date is
the Thursday it goes out. `test/sample-issue.md` shows the format. That one file makes the
email, the archive page and the feed. The build stops if the day is not a Thursday, a picture
is missing, or the finished email would be refused on Thursday.

- Merge before Thursday at 9 AM Central. An issue merged later is never sent by itself: give it
  the next Thursday's date.
- The archive page is public as soon as the issue is merged, so a few days before the email.
- To stop an issue, remove its file or set `SEND_ENABLED` to `"false"`.
- Use only facts that are already fine to share publicly.
- Quiet-week notes are in `src/data/newsletter-quiet.json`. Greg approves new ones.
- The design is in `src/lib/newsletter-email.mjs`.

## Limits and switches

- `DAILY_CAP`: confirmation emails per day, 50. Resend's free plan allows 100 for the whole studio.
- Sign-ups pause at 950 contacts. The free plan stops newsletters above 1,000.
- `SIGNUPS_OPEN` and `SEND_ENABLED` are off switches. Both start as `"false"`.

Run the tests after a build: `npm run test:newsletter`.
