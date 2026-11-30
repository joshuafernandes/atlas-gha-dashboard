// 
// Config helpers — read environment variables and return typed values.
//
// All env vars are read at request time (not build time) so you can change
// .env.local and restart the dev server without rebuilding.
//
// GitHub auth vars (one set required):
//   GitHub App:  GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY
//                optionally GITHUB_APP_INSTALLATION_ID
//   PAT fallback: GITHUB_TOKEN
//
// Required vars:   GITHUB_REPOS, NEXTAUTH_SECRET,
//                  GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, NEXTAUTH_URL
// Optional vars:   ALLOWED_EMAIL_DOMAIN, WORKFLOW_RUNS_LIMIT
// 

import type { RepoConfig } from '@/types'
import { listOwnerRepos } from './github'
import { usingGitHubApp } from './github-auth'
import { getCached, setCached } from './cache'

// Resolving owners hits the GitHub API, so cache the resolved list
const REPOS_CACHE_KEY = 'configured-repos'
const REPOS_CACHE_TTL_MS = 10 * 60 * 1000

/**
 * Parse GITHUB_REPOS into a list of {owner, name} objects.
 *
 * Format: comma-separated entries, each either
 *   "owner"       — every non-archived repo the token can see in that org/user
 *                   (with a GitHub App, only the repos its installation was granted)
 *   "owner/repo"  — a single repo
 * Example: GITHUB_REPOS=myOrgA,myOrgB/repo2
 *
 * With a GitHub App, explicit "owner/repo" entries the installation hasn't
 * been granted are dropped (with a warning), so only repos the app can access
 * are shown. With a PAT, explicit entries are used as-is.
 *
 * Returns an empty array (with a warning) if the variable is unset, so the
 * dashboard loads rather than crashing — you'll just see empty pages.
 * An owner whose repos can't be listed is logged and skipped.
 */
export async function getRepos(): Promise<RepoConfig[]> {
  const raw = process.env.GITHUB_REPOS ?? ''
  if (!raw.trim()) {
    console.warn('GITHUB_REPOS is not set — no repositories configured')
    return []
  }

  const cached = getCached<RepoConfig[]>(REPOS_CACHE_KEY)
  if (cached) return cached.data

  const entries = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const parts = entry.split('/')
      const [owner, name = '*'] = parts
      if (!owner || !name || parts.length > 2)
        throw new Error(`Invalid GITHUB_REPOS entry: "${entry}" — expected "owner" or "owner/repo"`)
      return { owner, name }
    })

  // Group entries by owner so each owner's accessible repos are listed once
  const byOwner = new Map<string, RepoConfig[]>()
  for (const r of entries) {
    const key = r.owner.toLowerCase()
    byOwner.set(key, [...(byOwner.get(key) ?? []), r])
  }

  const appMode = usingGitHubApp()
  const resolved = await Promise.all(
    [...byOwner.values()].map(async (ownerEntries) => {
      const owner = ownerEntries[0].owner
      const wantsAll = ownerEntries.some((r) => r.name === '*')
      if (!wantsAll && !appMode) return ownerEntries

      let accessible: RepoConfig[]
      try {
        accessible = await listOwnerRepos(owner)
      } catch (err) {
        console.error(`Failed to list repos for GITHUB_REPOS owner "${owner}":`, err)
        return []
      }
      if (wantsAll) return accessible

      const allowed = new Set(accessible.map((r) => r.name.toLowerCase()))
      return ownerEntries.filter((r) => {
        if (allowed.has(r.name.toLowerCase())) return true
        console.warn(`Skipping ${r.owner}/${r.name}: the GitHub App installation doesn't have access to it`)
        return false
      })
    }),
  )

  // Dedupe in case a repo is listed twice
  const seen = new Set<string>()
  const repos = resolved.flat().filter((r) => {
    const key = `${r.owner}/${r.name}`.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  setCached(REPOS_CACHE_KEY, repos, REPOS_CACHE_TTL_MS)
  return repos
}

/**
 * Look up owner/repo among the configured repos (case-insensitive).
 * API routes that take owner/repo from the query string must use the returned
 * entry, not the raw params, so a signed-in user can't point the app's GitHub
 * token at arbitrary repos and the request URL never contains user input.
 */
export async function findConfiguredRepo(owner: string, repo: string): Promise<RepoConfig | undefined> {
  const key = `${owner}/${repo}`.toLowerCase()
  return (await getRepos()).find((r) => `${r.owner}/${r.name}`.toLowerCase() === key)
}

/**
 * Optional: restrict Google sign-in to a single email domain.
 *
 * Example: ALLOWED_EMAIL_DOMAIN=consensys.net
 * → only @consensys.net addresses can log in.
 *
 * Leave unset to allow any Google account.
 */
export function getAllowedEmailDomain(): string | null {
  return process.env.ALLOWED_EMAIL_DOMAIN ?? null
}

/**
 * Number of past workflow runs to fetch per workflow on the Analytics page.
 *
 * More runs = better statistical accuracy but more API calls.
 * GitHub's API allows up to 100 per request (one request per workflow).
 * Defaults to 20.
 */
export function getWorkflowRunsLimit(): number {
  const raw = process.env.WORKFLOW_RUNS_LIMIT
  if (!raw) return 20
  const n = parseInt(raw, 10)
  if (isNaN(n) || n < 1) return 20
  return Math.min(n, 100) // GitHub API max per_page is 100
}
