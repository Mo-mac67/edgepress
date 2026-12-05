# Repository protection and release model

- **Development** happens in a private repository. Its CI must pass on `main` before anything is published.
- **Publishing**: the private repository's `publish-dist` workflow copies the source as one commit with no history to the public repository `Mo-mac67/edgepress`, using a deploy key that can write to that one repository only. A release candidate (x.y.z-rc.n) goes to the public branch `next` and becomes a pre-release; `latest` stays the stable version. GitHub runs `workflow_run` workflows from the default branch, so the Release workflow starts by itself for `next` only once main's `release.yml` lists `next` (from 4.0.0 on); before that, start it by hand: `gh workflow run release.yml -R Mo-mac67/edgepress --ref next`.
- **Releases**: the public repository's own CI runs on that commit; only when it passes does `release.yml` build the Cloudflare bundle, attest it (Sigstore via GitHub), publish `v<version>`, and delete every older release and tag. Installers refuse a bundle whose attestation does not name this repository's `release.yml`.
- **Who can change files**: only the owner account (2FA on) and the deploy key. No collaborators. Secret scanning, push protection and Dependabot are on.
- **Limits**: anyone who downloaded a version keeps it (MIT licence); deleting old releases only stops new downloads.
