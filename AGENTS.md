# Public Workshop instructions

## Public release workflow

- Carry every change intended for the public site through a feature branch, pull request, required checks, review, and approved merge. This workflow applies to public-site changes only; private-only work does not require public deployment or live-route checks.
- Run locally only the tests for what you changed. GitHub runs all of them. After the merge, open the live page once. If the change is not there yet, read the newest Cloudflare Pages check on the merge commit, not an older one that was replaced.
- Keep public READMEs accurate about canonical source and build commands.
- Public apps may request visitors' own browser-safe keys; keep them only in visitors' browsers.
- Keep unapproved work private. When Jihad approves a public release, transfer the approved original source and required assets into the public repository. Verify the source and checks before removing the private source copy; complete that private removal with a reviewed private commit and push.
- Local deletion does not update a remote repository or erase Git history. Never rewrite history without explicit approval.
- Pause if a public release would expose private or sensitive material, or if approval is missing. Local cleanup does not authorize publication, production merges, or hosting changes.
- An explicit request to push authorizes normal reviewed commits and pushes, not deletion of repositories or their history.
