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
- **Limit.** Joining stops at 950 contacts, checked just before a contact is created. The number
  used is the last count a person made in Resend, plus everyone who joined, or may have, since
  then. Resend's own number can be days old, so it never makes room. If it can't be read, nobody
  is added. Sign-ups also stop when the links already sent could fill the remaining places.
- **Only this Worker creates contacts.** That is a rule for people as much as code. See "Counting
  contacts". If Resend's number is higher than the private Worker can explain, joining stops
  until someone counts again.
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

## Counting contacts

`CONTACTS_COUNTED` on the private Worker is both the starting count and the pause switch. It holds
the time of the last count, in UTC, and the total: `2027-03-01T16:05Z 412`. With `paused`, or
anything that isn't a real time and a plain number, no new contact is created. It starts as
`paused`. Someone who already is a contact can still use a link they have, because that adds nobody.

The same count can be deployed again, but a different total needs a newer time. **After a pause, only
a count made later works.** Every sign-up or confirmation that finds a pause, in the Worker or in
its storage, records that moment for good. A pause that no visitor ran into is not recorded, which
is why step 2 below matters. A typing mistake counts as a pause too. If joining stopped by itself
because Resend showed too many contacts, that moment is recorded separately, and the count must be
newer than both.

**The rule: while joining is on, nobody and nothing else adds contacts to this Resend account.**
Not by hand, by import, by API, by another tool or by a Resend Automation, which can create
contacts by itself. The one exception is "We couldn't tell" below.

**To add contacts any other way, or to free places after deleting some:**

1. Set `CONTACTS_COUNTED` to `paused` and deploy the change.
2. Wait 15 minutes. Cloudflare can take five to pass a changed setting to storage. Then sign up on
   the page with your own address. It must say that sign-ups are taking a short break. This check
   also records the pause. If it says anything else, stop here.
3. Count every contact in Resend, in all segments, unsubscribed people included. Use the full
   contact list or an export, not the usage page.
4. Add or delete contacts. **After adding, the total may be 930 at most.** Wait until an import has
   finished.
5. Count again, and once more a few minutes later. Both counts must match. If in doubt, use the
   higher number.
6. Set `CONTACTS_COUNTED` to the time of the last count and the total, and deploy.
7. Wait 15 minutes and sign up once more. If it still says short break, someone visited while the
   pause was being switched off, which counts as seeing it again. Repeat steps 5 and 6.

Steps 5 to 7 are also how joining is opened for the first time, and how it resumes after
stopping by itself. Never use a time before the count was made or a guessed total.

**Why 930.** Waiting does not prove that every join has finished: Cloudflare sets no time limit on a
request. A request to create a contact is dropped if it is held up for more than 20 seconds, but
one that was sent may still work after its answer got lost. So the private Worker allows at most
20 requests that are under way or unclear, and 20 places stay free for them. Even if all of them
turn out to have worked, the total is 950.

**What this can't do.** Nobody can lock the Resend account to one Worker. If someone skips these
steps and Resend's number is behind as well, the private Worker can't know, and the total can
pass 950 by as many contacts as were added. The 50 places kept free below Resend's limit of 1,000
are for that. Once Resend's number catches up, joining stops.

## When someone needs a hand

- **"We couldn't tell whether you were added."** Look the person up in Resend. If they are missing
  and want to join, add them by hand, to this segment and with this topic on. No pause is needed:
  their place is already counted. Ask them to press the button in their email again, or to sign up
  again if it is older than 48 hours. Until they do, their place still counts as unclear, and after
  a new count it is counted twice. With 20 unclear places, joining stops. That errs on the safe side.
- **"You joined before, but we can't find you."** Their contact was deleted. Add them again with the
  steps above, because their place may have been freed.
- **Never change `LINK_KEY` once people have joined.** The fingerprints depend on it, so a new key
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

## Turning it off and going back

- **To stop:** set `SIGNUPS_OPEN` and `SEND_ENABLED` to `"false"` and `CONTACTS_COUNTED` to `paused`.
  This stops new work. It does not cancel work already under way: a join or a send that has
  started can still finish, and no waiting time proves that it has. Look in Resend to be sure.
- **Always keep** the private Worker, its storage and `LINK_KEY`. The storage holds the subscriber
  fingerprints, the places taken and the record of what was sent. Without them, people could be
  asked for twice, the limit would be wrong and an issue could go out again.
- **Never go back to any earlier version of this newsletter.** Every one of these failed a review:
  `0e5f324`, `73eb863`, `0eca28e`, `0a5c988` and `dc48467`. The versions before and between them have
  the same faults. Stay switched off and fix forward.

## Limits and switches

- `DAILY_CAP`: confirmation emails per day, 50. Resend's free plan allows 100 for the whole studio.
- `CONTACTS_COUNTED` (private) pauses joining. See "Counting contacts".
- `SIGNUPS_OPEN` (public) and `SEND_ENABLED` (private) are off switches. Both start as `"false"`.
- GitHub limits anonymous reads. If that blocks the Thursday checks, nothing is sent. The
  optional `GITHUB_READ_TOKEN` raises the limit and needs no access beyond public reading.

Run the tests after a build: `npm run test:newsletter`.
