# .github

Gateweave community health files and sponsor configuration.

`FUNDING.yml` gives every `gateweavehq` repository GitHub's Sponsor button for the organisation and the owner.

`.github/workflows/sponsor-label.yml` is a reusable workflow for product repositories. It labels an issue `sponsor` when its author publicly sponsors `gateweavehq` or `xgame92`. The workflow uses the repository's `GITHUB_TOKEN` by default. GitHub does not expose private sponsorships to that token; if private sponsorships must count too, add an organisation secret named `SPONSORS_TOKEN` whose maintainer scope can read them and pass only that secret as below. `SPONSORS_TOKEN` is used only for the sponsorship GraphQL reads; issue writes always use the repository's `GITHUB_TOKEN`.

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
    secrets:
      SPONSORS_TOKEN: ${{ secrets.SPONSORS_TOKEN }}
```

Run the script tests with:

```sh
node --test scripts/*.test.mjs
```
