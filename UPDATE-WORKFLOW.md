# Releasing an update

Pushing a version tag makes GitHub test the extension, get it signed by Mozilla and
publish it. Firefox checks for updates about once a day and installs them by itself.

This file is safe to publish. The only secrets are the two Mozilla key values, which
live in GitHub's settings and nowhere else.

## Every release

1. In `CHANGELOG.md`, move the notes under `[Unreleased]` to a heading for the new
   version. Commit everything; the next step refuses to run with uncommitted changes.

2. Bump the version. This updates `package.json` and `package-lock.json`, commits, and
   creates the tag. Use `minor` instead of `patch` for new features.

   ```powershell
   deno run -A npm:npm@11 version patch
   ```

3. Push the commit and its tag. This starts the release.

   ```powershell
   git push --follow-tags
   ```

4. Open the [Actions page](https://github.com/RareSquid/spell-squid/actions). When the
   tests pass, the run pauses: choose **Review deployments**, tick `release`, approve.

5. When the run is green, the update is live on the
   [Releases page](https://github.com/RareSquid/spell-squid/releases). To get it now, open
   `about:addons` in Firefox, click the gear and choose **Check for Updates**.

Pushing to `main` without a tag never releases anything.

## Installing it the first time

Open this link in Firefox. It always gives the newest version:

<https://github.com/RareSquid/spell-squid/releases/latest/download/spell-squid.xpi>

Version 0.3.0 cannot update itself, and later versions have a different add-on ID, so
Firefox treats them as a separate add-on. Anyone on 0.3.0 must remove it, install from this
link once, and re-add the words in their personal dictionary.

## If something goes wrong

| Problem | What to do |
|---|---|
| Tests or lint failed | Nothing was sent to Mozilla. If it looks like a one-off, re-run the job. Otherwise fix it, commit, and release the next version. |
| "Tag must match package.json" failed | The tag was made by hand. Use the command in step 2. |
| Signing failed with *Unauthorized* | The keys are missing, mistyped or revoked. Check them in the `release` environment, then re-run the job. |
| Signing timed out | Mozilla is probably reviewing it by hand. Check the [Developer Hub](https://addons.mozilla.org/developers/addons). Users stay on their current version. |
| Mozilla says the version already exists | Each version number can be submitted only once. Release the next version. |
| Only the `publish` job failed | Re-run that job within 7 days. The signed file is kept that long. |
| A bad version went out | Firefox never downgrades. Revert the change and release a higher version. |

## One-time setup

Do these in order, before the first release.

- [ ] Commit and push the release workflow, then make the repository public. Firefox
      cannot download updates from a private one.
- [ ] GitHub → **Settings → Environments** → create `release`. Allow only the tag pattern
      `v*`, and add yourself as a required reviewer.
- [ ] Create [Mozilla API keys](https://addons.mozilla.org/developers/addon/api/key/) and
      paste them into that environment's secrets: the JWT issuer as `AMO_JWT_ISSUER`, the
      JWT secret as `AMO_JWT_SECRET`.

## Keeping the keys safe

- Use the `release` environment's secrets, not repository secrets, which any workflow in
  the repository could read.
- Never put the keys in a file, a command, an issue, a screenshot or a chat.
- If one leaks, revoke it on the Mozilla API keys page first, then create new ones and
  update GitHub. Deleting the leaked text is not enough.

## Never change

- The add-on ID, `spell-squid@raresquid.github.io`. Updates are matched on it.
- The repository's name or owner, without a plan: installed copies look for updates at
  the address in `src/manifest.base.json`.
