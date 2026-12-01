# .github

Gateweave community health files and sponsor configuration.

`FUNDING.yml` gives every `gateweavehq` repository GitHub's Sponsor button for the verified personal maintainer profile. The organization destination can be added when its Sponsors listing is live.

`.github/workflows/sponsor-label.yml` is a reusable workflow for product repositories. It labels an issue `sponsor` when the issue author's exact GitHub login publicly sponsors `xgame92`. Eligibility is exact-login only: sponsorship by an organization does not label issues opened by that organization's members, and private sponsorships are never used because the label is public. The workflow uses only the repository's `GITHUB_TOKEN`.

A product repository calls it with a workflow like:

```yaml
name: Sponsor label
on:
  issues:
    types: [opened]

permissions:
  issues: write

jobs:
  sponsor:
    uses: gateweavehq/.github/.github/workflows/sponsor-label.yml@main
```

Run the script tests with:

```sh
node --test scripts/*.test.mjs
```
