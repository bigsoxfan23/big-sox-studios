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

- **One request per person, ever.** Resend documents no safe way to repeat "create a contact". So
  the private Worker writes down that it is about to ask, then asks once. That note never expires.
  After a timeout, crash or unclear answer, later tries only look for the contact. If it is there,
  they finish the job. If not, the visitor is asked to write to support. Only a clear refusal from
  Resend (400, 401, 403, 422 or 429) allows another request.
- **Not found means not found.** Only Resend's documented `not_found` error counts as a missing
  contact. A success with missing or wrong details changes nothing.
- **Limit.** Joining stops at 950 contacts, checked just before a contact is created. Everyone who
  joined here, or may have, is counted on top of the most contacts ever seen from elsewhere, so a
  count that is hours or days old can't let extra people in. Sign-ups also stop when the links
  already sent could fill the remaining places. If the count can't be read, nobody is added.
- **This newsletter only.** Subscriptions use a Resend topic whose default is `opt_out`. Confirming
  turns on that topic and no other. Someone who unsubscribed from all studio email is not switched
  back on: the page asks them to write to support.

## Privacy

- Confirmed addresses are kept only in Resend. Nothing in this repository, Notion, an AI
  chat or a log may contain one. Tests use invented addresses.
- Cloudflare stores scrambled fingerprints, not addresses. An unconfirmed address travels
  encrypted inside its own confirmation link, which works for 48 hours.
- The fingerprint of everyone who joined, or may have, stays in Cloudflare after they unsubscribe or
  their contact is deleted. It is what prevents a second request.
- Resend's delivery log also shows the address each confirmation email went to.

## When someone needs a hand

- **"We couldn't tell whether you were added."** Look the person up in Resend. If they are missing
  and want to join, add them there by hand, to this segment and with this topic on. This is also
  how someone rejoins after their contact was deleted. Their place is already counted.
- **Add contacts by hand only when needed.** While Resend's count is behind, the private Worker
  can't tell a contact added by hand from one that joined here.
- **Places don't free up by themselves.** Deleting contacts doesn't lower the private Worker's own
  count. If the list ever gets near 950, resetting that count is a small, reviewed change.
- **Don't change `LINK_KEY` once people have joined.** The fingerprints depend on it, so a new key
  would forget who was already asked for and stop every open link.

## Sending

Everything goes by the real time in Austin on Thursday, whatever time a run was scheduled for.

1. **By 8:30, merge.** The latest change to the issue must come from a pull request that Greg's
   account merged into `main` by 8:30:00 AM. GitHub's own merge time decides. An edit after that
   stops the whole week's email, the earlier version included. In a quiet week the same goes for
   the notes and for any change in the issues folder.
2. **8:00 to 8:59, lock.** The private Worker reads today's issue from GitHub, builds the email and
   compares its fingerprint with `/newsletter/seal.json` on the live site. Then it stores that
   exact email. Later tries in this hour pick up newer changes approved by 8:30.
3. **9:00 to 9:59, send.** It repeats those checks. If anything differs from the locked version,
   nothing goes out: not the old version, and not the new one. The clock is read one last time
   directly before the send request, and none starts after 9:59:44, because it can take ten
   seconds. An unclear answer while sending counts as sent, so nothing goes out twice.

With no issue, a pre-approved quiet-week note goes out, and the second of two quiet weeks in a
row is skipped. If approval, content or time can't be established, nothing is sent.

Previews are never a source. The content comes from `main` on GitHub, and `seal.json` holds only
fingerprints from the production site.

## Writing an issue

Add one file to `src/content/newsletter/`, named `YYYY-MM-DD-short-name.json`, where the date is
the Thursday it goes out. `test/sample-issue.json` shows the format. That one file makes the
email and the archive page. The build stops if the day is not a Thursday, a picture is missing,
or the finished email would be refused on Thursday.

- **Merge by 8:30 AM Central on Thursday.** An issue merged later is never sent by itself: give it
  the next Thursday's date.
- Saving straight to `main` is not approval. The issue must come in through a merged pull request.
- The archive page is public as soon as the issue is merged, so a few days before the email.
- To stop an issue, remove its file, or set `SEND_ENABLED` to `"false"`.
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
