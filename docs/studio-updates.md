# Studio Updates

Dated announcements live in `src/content/updates/`, one Markdown file each. The
homepage shows the latest three under What's New. `/updates/` shows all of them.

## Entry format

| Field | Rule |
| --- | --- |
| `title` | Up to 90 characters. No two updates may share a title. |
| `date` | The day it happened, never in the future. |
| `status` | `Planned`, `In Progress` or `Completed`. |
| `summary` | Up to 320 characters. |
| `projects` | Optional list of project slugs. Each must exist. |
| body | Optional extra detail, shown only in the archive. |

A broken rule stops the build, so the live site stays on its last good version.
Edit entries at `/admin/` under Studio Updates, or by pull request.

## Weekly editorial review

Any authorized AI can run this. **It is not scheduled yet.** It starts only after
a full trial and the owner's approval.

1. **Gather.** Read what changed since the last review: merged pull requests,
   releases and accepted milestones. Use the source record, not a summary of it.
2. **Decide.** Keep only what a visitor would care about. `Completed` needs the
   owner's recorded acceptance or a live check. Merged code alone is `In Progress`.
3. **Check for repeats.** Compare with every existing entry. A project's next
   milestone is a new update; the same milestone reworded is not.
4. **Skip quiet weeks.** With nothing worth saying, record "no update" privately
   and open no pull request.
5. **Get the wording approved first.** This repository is public, so a draft pull
   request is already visible to anyone. Put the proposed text and its evidence in
   the private workspace, and push only what the owner has cleared.
6. **Propose.** Open one draft pull request with the update and any matching
   changes to project pages, About or agent profiles. Never include evidence links.
7. **Check.** Run the commands below. An AI that did not write the change reviews it.
8. **Publish.** Only the owner approves the merge. Merging deploys the site.

```sh
PRIVATE_TERMS_FILE=/path/outside/this/repo node scripts/check-public-content.mjs
npm run validate
node --test tests/studio-updates.test.mjs
```

The private terms list holds names that must never be published. Keep it outside
this repository. CI runs the same check without it, so run it locally before
pushing. The check catches patterns, not judgment: read the text as well.

## Undo

Revert the merge commit in a new pull request. For an urgent problem, the owner can
roll the site back to its previous version in Cloudflare, then revert in GitHub.
