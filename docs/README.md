
# Atlas — GitHub Actions & Security Dashboard

**A self-hosted GitHub Actions and security dashboard for multiple repos: CI status, workflow
analytics, PRs, dependency, code scanning and secret scanning alerts with fix guidance.**

GitHub's built-in views make it hard to see CI health across many repositories at once. CircleCI has
a dashboard like this but GitHub Actions doesn't, so... this is my attempt at one.

## Screenshots

![Atlas GitHub Dashboard: workflow analytics with success rate, duration and run history per workflow](img/ci.jpg)

Pull requests with CI status
![Atlas GitHub Dashboard: pull requests with live CI build status](img/prs.jpg)

Code scanning alerts
![Atlas GitHub Dashboard: code scanning alerts with fix guidance](img/code-scanning.jpg)

Dependency alerts
![Atlas GitHub Dashboard: vulnerable dependency alerts with fix guidance](img/dependencies.jpg)

## Description

Atlas is a Next.js 15 (Node 24) app that monitors GitHub Actions CI across multiple repos. It shows:

- Open pull requests with live build status, failed jobs and review state
- Workflow analytics: success rate, duration, re-run rate and runs per day
- Test failures parsed from JUnit artifacts and check run annotations
- Dependency, code scanning and secret scanning alerts, each with a "How to fix" panel suggesting
  concrete remediation steps

## Folder layout
```
.
├── src/
│   ├── app/
│   │   ├── (dashboard)/                    # authenticated dashboard pages
│   │   │   ├── layout.tsx                  # sidebar + header shell
│   │   │   ├── prs/                        # pull requests + CI status
│   │   │   ├── workflows/                  # analytics, sparklines, metrics
│   │   │   ├── code-scanning/              # open SAST/DAST alerts
│   │   │   ├── dependency-alerts/          # open dependency vulnerabilities
│   │   │   └── secret-scanning/            # open secret scanning alerts
│   │   ├── api/
│   │   │   ├── auth/[...nextauth]/route.ts # NextAuth handler
│   │   │   ├── prs/route.ts                # fetches PRs + workflow runs (30s cache)
│   │   │   ├── workflows/route.ts          # fetches workflow metricshttps://github.com/joshuafernandes/atlas-github-dashboard/settings/rules/new?target=branch&enforcement=disabled (2min cache)
│   │   │   ├── code-scanning/route.ts      # fetches code scan alerts (10min cache)
│   │   │   ├── secret-scanning/route.ts    # fetches secret scanning alerts (10min cache)
│   │   │   ├── dependency-alerts/route.ts  # fetches Dependabot alerts (10min cache)
│   │   │   ├── repos/route.ts              # returns configured repo list
│   │   │   └── healthz/route.ts            # health check endpoint
│   │   ├── login/                          # Google OAuth login page
│   │   └── providers.tsx                   # SessionProvider + ThemeProvider
│   ├── lib/
│   │   ├── github.ts                       # all GitHub REST + GraphQL API calls
│   │   ├── github-auth.ts                  # GitHub App JWT + installation token management
│   │   ├── cache.ts                        # in-process TTL cache (avoids rate limits)
│   │   ├── config.ts                       # env var parsing (repos, token, limits)
│   │   ├── auth.ts                         # NextAuth config + Google OAuth
│   │   ├── utils.ts
│   │   └── date.ts
│   ├── types/
│   │   └── index.ts                        # shared TypeScript types
│   ├── components/
│   │   ├── ui/                             # shadcn/ui primitives (button, badge, card…)
│   │   └── common/                         # custom dashboard components
│   │       ├── PrList/
│   │       ├── WorkflowStats/
│   │       ├── WorkflowBadge/
│   │       ├── CodeScanAlerts/
│   │       ├── DependencyAlerts/
│   │       ├── SecretScanAlerts/
│   │       ├── Header/
│   │       ├── Sidebar/
│   │       ├── RepoFilter/
│   │       └── ThemeToggle/
│   └── middleware.ts                       # route protection via next-auth
├── .github/workflows/
├── Dockerfile
├── renovate.json
└── .env.local.example                      # all required env vars documented here
```

The app uses the Next.js App Router (hence no `pages/`) for its nested layouts and async server-side
data fetching. `src/app` is the routing root, and each folder with a `page.tsx` is a route, e.g.
`app/(dashboard)/prs` serves `/prs`. `(dashboard)` is a route group: the parentheses keep it out of
the URL, and it exists so every dashboard page shares one layout (`src/app/(dashboard)/layout.tsx`).

## 1. GitHub App setup

The dashboard authenticates as a GitHub App, which allows it to span multiple organisations without
tying credentials to a personal user account.

The dashboard calls these GitHub API endpoints:

| Endpoint | Used for |
|---|---|
| `GET /repos/:owner/:repo/pulls` | PR list |
| `POST https://api.github.com/graphql` | Review decisions (approved / changes requested) |
| `GET /repos/:owner/:repo/actions/runs` | Workflow runs per PR commit |
| `GET /repos/:owner/:repo/actions/runs/:id/jobs` | Failed / in-progress job names |
| `GET /repos/:owner/:repo/commits/:sha/check-runs` | Test counts (dorny/test-reporter etc.) |
| `GET /repos/:owner/:repo/actions/workflows` | Workflow list for analytics page |
| `GET /repos/:owner/:repo/code-scanning/alerts` | Code scanning alerts page |
| `GET /repos/:owner/:repo/dependabot/alerts` | Dependency alerts page |
| `GET /repos/:owner/:repo/secret-scanning/alerts` | Secret scanning alerts page |

#### 1.1 Create the GitHub App

Go to **GitHub → Settings → Developer settings → GitHub Apps → New GitHub App**.

- **Homepage URL**: your dashboard URL (or `http://localhost:3000` for dev)
- **Webhooks**: uncheck "Active" — not needed
- **Where can this app be installed**: "Any account"

Set these permissions:

You only need repository permissions for this app, not global or account

| Permission | Level | Required for |
|---|---|---|
| **Actions** | Read | Workflow runs, jobs, workflow list |
| **Checks** | Read | Test counts from check runs |
| **Code scanning alerts** | Read | Code scanning page (optional — omit if not needed) |
| **Dependabot alerts** | Read | Dependency alerts page (optional) |
| **Metadata** | Read | Mandatory baseline |
| **Pull requests** | Read | PR list + review decisions |
| **Secret scanning alerts** | Read | Secret scanning alerts page (optional — requires GitHub Advanced Security) |

After creating the app, generate a private key from the app's settings page — this downloads a `.pem` file.

#### 1.2 Install the app

In the app's **Install App** tab, install it into your personal account and each organisation that
owns repos in `GITHUB_REPOS`. The dashboard auto-discovers the installation ID for each org at
startup.

#### 1.3 Collect credentials

| Value | Where to find it |
|---|---|
| App ID | App settings page, top section |
| Private key | Downloaded `.pem` file after generating a key |

| ⚠️ **Note**: The app uses a private key in pkcs8 fromat, but GitHub generates them in pkcs1. To convert: `openssl pkcs8 -topk8 -nocrypt -in key.pem -out key-pkcs8.pem`
| ---  


> **PAT fallback**: set `GITHUB_TOKEN` instead of the app vars if you prefer a classic PAT.
The dashboard uses app credentials when `GITHUB_APP_ID` + `GITHUB_APP_PRIVATE_KEY` are present,
and falls back to `GITHUB_TOKEN` otherwise.

| ⚠️ **Note**: If you are using a classic PAT please note that the scope is ALL repos (private & public). So use this with caution
| ---                                                                                                                                                                              |

## 2. Setup

Copy the example env file and fill in your values:
```bash
cp .env.local.example .env.local
```

| Variable | Required | Description |
|---|---|---|
| `GITHUB_APP_ID` | yes* | Numeric app ID from the GitHub App settings page |
| `GITHUB_APP_PRIVATE_KEY` | yes* | PEM private key in pkcs8 format — use real newlines in `.env.local`, or `\n`-escaped for Docker/CI |
| `GITHUB_APP_INSTALLATION_ID` | no | Pin to a specific installation (skips auto-discovery; useful if app is installed on one account only) |
| `GITHUB_TOKEN` | yes* | Classic or fine-grained PAT — used as fallback when app vars are absent |
| `GITHUB_REPOS` | yes | Comma-separated entries: `owner` for every non-archived repo the token can see in that org/user, or `owner/repo` for a single repo, e.g. `myOrgA,myOrgB/repo2`. With a GitHub App, a bare `owner` lists only the repos the installation has been granted: if the app is installed on 5 repos, you see those 5. With a PAT, it lists every repo the PAT can see, including all public repos in the org |
| `GOOGLE_CLIENT_ID` | yes | From [Google Cloud Console](https://console.cloud.google.com/apis/credentials) |
| `GOOGLE_CLIENT_SECRET` | yes | Same credential |
| `NEXTAUTH_SECRET` | yes | Run `openssl rand -base64 32` |
| `NEXTAUTH_URL` | yes | `http://localhost:3000` for dev, full URL in prod |
| `ALLOWED_EMAIL_DOMAIN` | no | Restrict login to e.g. `myOrg.net` |
| `WORKFLOW_RUNS_LIMIT` | no | Runs fetched per workflow for sparklines (default `20`, max `100`) |

*Either `GITHUB_APP_ID` + `GITHUB_APP_PRIVATE_KEY` **or** `GITHUB_TOKEN` is required.

> **Optional security scanning pages**: The code scanning, dependency alerts, and secret scanning pages
require the corresponding GitHub App permissions (or PAT scopes) to be set. If a repo is missing a
required permission, the dashboard shows an info note for that repo rather than failing — the rest
of the data still loads.

Install dependencies:
```bash
npm install
```

## 3. Run

```bash
npm run dev
```

Opens at [http://localhost:3000](http://localhost:3000). Hot-reload is on via Turbopack.

## 4. Docker

#### 4.1 Build
```bash
docker build -t atlas-github-dashboard .
```

#### 4.2 Run
```bash
docker run -p 3000:3000 \
  -e GITHUB_APP_ID=123456 \
  -e GITHUB_APP_PRIVATE_KEY="$(cat /path/to/private-key.pem | tr '\n' '\\n')" \
  -e GITHUB_REPOS=myOrgA/repo1,myOrgB/repo2 \
  -e GOOGLE_CLIENT_ID=xxx \
  -e GOOGLE_CLIENT_SECRET=xxx \
  -e NEXTAUTH_SECRET=xxx \
  -e NEXTAUTH_URL=http://localhost:3000 \
  atlas-github-dashboard
```

The image has a `HEALTHCHECK` against the unauthenticated `/api/healthz` endpoint.

#### 4.3 Docker Hub (CI)

Pushing to `master` or tagging `vX.Y.Z` triggers `.github/workflows/docker.yml`, which builds a
multi-platform image (`linux/amd64` + `linux/arm64`) with SBOM + provenance attestations and pushes
it to Docker Hub as `<DOCKERHUB_USERNAME>/atlas-github-dashboard`. PRs build the image but don't push.

| Tag | When |
|-----|------|
| `latest`, `master`, `sha-<short>` | push to `master` |
| `1.2.3`, `1.2`, `1`, `sha-<short>` | tag `v1.2.3` |

Setup (Settings → Environments → `dockerhub`):

| Name | Type | Value |
|------|------|-------|
| `DOCKERHUB_USERNAME` | **Variable** | Docker Hub user or org that owns the repo |
| `DOCKERHUB_TOKEN` | Secret | Docker Hub access token with *Read & Write* scope |

`DOCKERHUB_USERNAME` must be a variable, not a secret: it's part of the image name, and GitHub
strips step outputs that contain secret values, which would leave the build with no tags.

## 5. Security remediation guidance

Each alert on the security pages has a collapsible **How to fix** panel (logic in
`src/lib/remediation.ts`), built purely from data the GitHub API already returns:

- **Dependabot** — upgrade commands for the detected package manager (npm/yarn/pnpm, pip/poetry/uv,
  Maven/Gradle, Go, Cargo, Bundler, NuGet, Composer, Actions), with override/resolution/constraint
  snippets for transitive dependencies and mitigation steps when no patch exists. Each repo also gets a
  **Fix plan** that groups alerts by package, so you can see e.g. "3 upgrades resolve 11 of 12 alerts".
  Urgency takes severity, runtime-vs-dev scope and EPSS exploit probability into account.
- **Code scanning** — rule-specific fixes for CodeQL's GitHub Actions queries (missing permissions,
  unpinned actions, expression injection, untrusted checkout, …), CWE-based guidance otherwise, plus the
  scanning tool's own help text and links to the rule docs and CWE entry.
- **Secret scanning** — revoke/rotate steps with a direct link to the provider's key management page for
  common secret types, prioritised by validity (still valid / revoked), public leaks and push-protection
  bypasses.
