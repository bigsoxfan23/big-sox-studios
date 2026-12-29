# The Sock Drawer

The studio's weekly email. **Status: built and tested locally. Not deployed.**

| Part | Job | Secrets |
| --- | --- | --- |
| `signup.mjs`, public | Checks visitors and passes requests on | `RATE_KEY`, `TURNSTILE_SECRET_KEY`. No Resend key |
| `keeper.mjs`, private, no web address | Emails confirmation links, adds subscribers, sends the weekly issue | `RESEND_FULL_KEY`, `LINK_KEY` |

`subscribers.mjs` and `weekly.mjs` are the two halves of the private Worker.

## Joining

The public Worker can ask the private one for two things only: email a link to an address, and
use a link. The private Worker makes the link and sends it straight to the inbox, so the public
one never sees it before the person uses it. There is no way to name an address and add it.

- **One use.** One confirmation at a time can hold a link. A clear failure frees it at once.
  After an unclear answer from Resend it stays held for two minutes, and the next try looks for
  the contact before creating one.
- **Limit.** Joining stops at 950 contacts, checked just before a contact is created. Joins in
  progress and from the last hour are added to Resend's count, in case that updates late. Sign-ups
  also stop when the links already sent could fill the remaining places. If the count can't be
  read, nobody is added.
- **This newsletter only.** Subscriptions use a Resend topic whose default is `opt_out`. Confirming
  turns on that topic and no other. Someone who unsubscribed from all studio email is not switched
  back on: the page asks them to write to support.

## Privacy

- Confirmed addresses are kept only in Resend. Nothing in this repository, Notion, an AI
  chat or a log may contain one. Tests use invented addresses.
- Cloudflare stores scrambled fingerprints, not addresses. An unconfirmed address travels
  encrypted inside its own confirmation link, which works for 48 hours.
- Resend's delivery log also shows the address each confirmation email went to.

## Sending

Everything goes by the real time in Austin on Thursday, whatever time a run was scheduled for.

1. **8:00 to 8:59, lock.** The private Worker reads today's issue from GitHub's `main` branch. The
   file's latest change must come from a pull request that Greg's account merged into `main`. It
   builds the email and compares its fingerprint with `/newsletter/seal.json` on the live site.
   Then it stores that exact email. Later tries in this hour pick up newer approved changes.
2. **9:00 to 9:59, send.** It repeats those checks. If anything differs from the locked version,
   nothing goes out: not the old version, and not the new one. The clock is checked again just
   before sending. An unclear answer while sending counts as sent, so nothing goes out twice.

With no issue, a pre-approved quiet-week note goes out, and the second of two quiet weeks in a
row is skipped. If approval, content or time can't be established, nothing is sent.

Previews are never a source. The content comes from `main` on GitHub, and `seal.json` holds only
fingerprints from the production site.

## Writing an issue

Add one file to `src/content/newsletter/`, named `YYYY-MM-DD-short-name.json`, where the date is
the Thursday it goes out. `test/sample-issue.json` shows the format. That one file makes the
email and the archive page. The build stops if the day is not a Thursday, a picture is missing,
or the finished email would be refused on Thursday.

- **Merge by 8:30 AM Central on Thursday**, so the site is live before the last lock at 8:40. An
  issue merged later is never sent by itself: give it the next Thursday's date.
- Saving straight to `main` is not approval. The issue must come in through a merged pull request.
- The archive page is public as soon as the issue is merged, so a few days before the email.
- To stop an issue, remove its file before 9 AM, or set `SEND_ENABLED` to `"false"`.
- Use only facts that are already fine to share publicly.
- Quiet-week notes are in `src/data/newsletter-quiet.json`. Greg approves new ones.
- The design is in `src/lib/newsletter-email.mjs`. After changing it, deploy the private Worker
  again. Until then the fingerprints differ and nothing is sent.

## Limits and switches

- `DAILY_CAP`: confirmation emails per day, 50. Resend's free plan allows 100 for the whole studio.
- `SIGNUPS_OPEN` (public) and `SEND_ENABLED` (private) are off switches. Both start as `"false"`.
- GitHub limits anonymous reads. If that blocks the Thursday checks, nothing is sent. The
  optional `GITHUB_READ_TOKEN` raises the limit and needs no access beyond public reading.

Run the tests after a build: `npm run test:newsletter`.
