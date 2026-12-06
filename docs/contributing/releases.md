# Releases

CadKit uses one version in `pyproject.toml` and `desktop/package.json`
(`cadkit.__version__` reads package metadata automatically). The release
workflow checks both against a `vMAJOR.MINOR.PATCH` tag. The current release
targets are macOS Apple Silicon (`arm64`), plus Linux `x64` and `arm64`.

## Development

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and Node 24:

```sh
uv sync --locked --extra desktop
uv run pytest tests -q
cd desktop
npm ci
npm run setup
npm run test:runtime
npm run build
```

`uv.lock` records Python dependencies for all supported platforms.
The cq_warehouse fastener code and catalogue data are bundled privately at a
fixed revision; see `src/cadkit/_vendor/cq_warehouse/README.md` for provenance
and update instructions. `.python-version` selects Python 3.12.
Use `uv lock --upgrade` deliberately, then test all release targets.
The consumer package still supports Python 3.11 and later; uv is the
repository's development and release tool, not a requirement imposed on
callers of the Python package.

CI runs Python tests, sharded desktop/MCP integration tests, runtime-selection
tests, skill validation and a strict documentation build. Package builds run
in parallel with CI and verify a live CAD scene inside each packaged app.

## Check Python distributions

```sh
uv build --no-sources
uvx --from 'twine>=6,<7' twine check --strict dist/*.whl dist/*.tar.gz
uv run --no-project python scripts/check_distribution.py
```

The installation check creates a fresh consumer project for each wheel and
source archive, installs it with `uv add`, builds catalogue hardware without
the external cq_warehouse package, and exports a model using the installed CLI.
CI runs these checks on all four release platforms with Python 3.12, plus
Linux x64 with Python 3.11, 3.13 and 3.14. Use `--python 3.11` to select another interpreter.

## PyPI

Configure [Trusted Publishing](https://pypi.org/manage/project/cadkit-py/settings/publishing/):

- Project: `cadkit-py`
- Owner: `aurkakoak`
- Repository: `cadkit`
- Workflow: `release.yml`
- Environment: `pypi`

Use the matching `pypi` GitHub environment. Publishing uses OIDC; no API token is required.

## Build installers

On the target operating system and architecture:

```sh
cd desktop
npm ci
npm run bundle:python
npm run package -- --mac --arm64 --publish never
# Linux: --linux --x64 or --linux --arm64
```

The bundle script copies a complete uv-managed Python distribution, installs
locked desktop dependencies and the built CadKit wheel, then relocates it to
a path containing spaces and tests a real CAD scene. It does not ship a venv
whose interpreter points back to the CI machine. Electron includes this
runtime outside its application archive. Users can still choose a project
environment with `--python` for extra project dependencies.

Packaging checks the bundled platform, architecture and CadKit version against
the desktop build. If they differ, run `npm run bundle:python` before packaging.

The packaged app opens Projects when launched without a project. Users choose an
existing folder or create a writable starter or bracket example. The packaged
smoke test explicitly opens a bracket copy to verify the worker and renderer.
MCP configuration uses the app executable with `--mcp`, so users do not need to
install Node separately.

Run the packaged smoke check before distributing:

```sh
npm run smoke:package -- release/mac-arm64/CadKit.app/Contents/MacOS/CadKit
# Linux x64: release/linux-unpacked/cadkit-desktop
# Linux arm64: release/linux-arm64-unpacked/cadkit-desktop
```

## Publish a version

Releases run automatically from Conventional Commit prefixes pushed to `main`—no
local version bumps, lockfile edits, or manual tagging required:

| Commit prefix on `main` | Version bump |
| --- | --- |
| `fix:`, `perf:`, `revert:` (optional `(scope)`) | `patch` (`0.8.1 → 0.8.2`) |
| `feat:` (optional `(scope)`) | `minor` (`0.8.1 → 0.9.0`) |
| `<type>!:` or `BREAKING CHANGE:` footer | `major` (`0.8.1 → 1.0.0`) |
| `chore:`, `docs:`, `ci:`, `test:`, `refactor:`, other | CI only (no release) |

On every push to `main`:

1. `prepare` scans commits since the latest `vX.Y.Z` tag and picks the highest
   bump (`major > minor > patch`).
2. If a release is warranted, `prepare` bumps `pyproject.toml` and
   `desktop/package.json`, refreshes `uv.lock` and `desktop/package-lock.json`,
   and commits `chore(release): vX.Y.Z` to `main`.
3. `checks` (3-way sharded desktop UI tests, Python tests, wheel/sdist checks,
   docs), `package` (macOS Apple Silicon, Linux x64, Linux arm64), and
   `python-and-skill` run **in parallel** on that exact commit.
4. Once every check and package smoke test passes, `publish` creates the
   `vX.Y.Z` tag and GitHub Release with all assets and `SHA256SUMS`, and
   `publish-pypi` uploads the wheel and source archive to PyPI via Trusted
   Publishing.

If no releasable commits exist since the latest tag, `release.yml` runs only
`checks` and skips packaging and publishing.

Manual overrides are also available via **Actions → Release → Run workflow**
(or `gh workflow run release.yml -f bump=patch`), supporting `auto`, `patch`,
`minor`, `major`, `none`, dry-run (`publish=false`), and `python_only=true`.
Do not move a published version tag to new code; release a new patch version.

If PyPI publishing fails, the GitHub release remains published. Fix the publisher
configuration and rerun only the failed job. `uv publish` skips identical files
already uploaded, allowing recovery from a partially completed upload. Do not
replace an uploaded distribution with changed contents under the same version.

Expected assets:

- `CadKit-VERSION-macos-arm64.dmg` and `.zip`
- `CadKit-VERSION-linux-x64.tar.gz` and `CadKit-VERSION-linux-arm64.tar.gz`
- `cadkit_py-VERSION-py3-none-any.whl` and `cadkit_py-VERSION.tar.gz`
- `cadkit-skill-VERSION.zip` and `SHA256SUMS`

## Code signing

Without credentials, macOS builds are unsigned or ad-hoc signed. Gatekeeper
can warn or block launch. The installer preserves this protection.
For public distribution without those warnings, configure
the repository's Actions secrets before building the release:

- `CSC_LINK`, `CSC_KEY_PASSWORD` (Developer ID certificate).
- `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` (notarization).

See [electron-builder code signing](https://www.electron.build/code-signing.html)
for certificate formats and alternative signing services. Certificate passwords
belong in Actions secrets, never in this repository. A signed build should be
downloaded and opened on a separate Mac before announcing it.

## Install script

GitHub Pages serves `install.sh` from the source script. It resolves a published
GitHub Release, selects the matching operating system and architecture, and
verifies the asset's checksum before installing without sudo. The app includes
its Python environment.

On macOS, it installs to `~/Applications` and preserves the previous app if
replacement fails. On Linux, it installs the native `.tar.gz` bundle to
`~/.local/share/cadkit`, creates the `~/.local/bin/cadkit-desktop` launcher and
adds `~/.local/share/applications/cadkit.desktop` to the app menu.

To select a specific macOS version or location:

```sh
curl -fsSL https://aurkakoak.github.io/cadkit/install.sh | \
  CADKIT_VERSION=0.6.0 CADKIT_INSTALL_DIR="$HOME/Applications" sh
```

The script requires a published release; a draft or Actions artifact is not
available through the latest-release URL.

## Documentation and skill

The site consists of `site/` for the small static landing page, Material for
MkDocs at `/docs/`, and the macOS/Linux installer script. Build it with:

```sh
uv run --locked --only-group docs python scripts/build_site.py
```

The combined output is `build/site/`. The Pages workflow deploys this directory
when `main` changes. Configure **Settings → Pages → Source → GitHub Actions**
once in GitHub. The source URL is `https://aurkakoak.github.io/cadkit/`.

`npx skills` installs directly from GitHub; it has no npm publishing step for
individual skills. The committed `skill/` directory includes the instructions
and their reference files. Refresh those references with
`python scripts/sync_skill.py`; CI's `--check` rejects stale or broken content.
Test discovery without installing into an agent:

```sh
npx skills add ./skill --list
```

Publishing this repository makes `npx skills add aurkakoak/cadkit --skill cadkit`
available. The [skills.sh directory](https://skills.sh/docs) derives discovery
and rankings from CLI usage; a listing or ranking is not guaranteed by a push.
