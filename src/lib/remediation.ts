//
// Remediation guidance for security alerts.
//
// Turns a Dependabot / code scanning / secret scanning alert into concrete
// "what do we do about this" advice: a one-line summary, ordered steps,
// copy-pasteable commands and links. Everything here is derived from fields
// the GitHub API already returns — no extra API calls.
//
// The advice is deliberately ecosystem/rule specific where we can tell
// (npm vs pnpm vs Maven, direct vs transitive, CWE-79 vs CWE-89, AWS key vs
// GitHub PAT) and falls back to generic guidance otherwise.
//

import type { CodeScanAlert, DependabotAlert, SecretScanAlert } from '@/types'

export interface RemediationCommand {
  label: string
  cmd: string
}

export interface RemediationLink {
  label: string
  href: string
}

export interface Remediation {
  summary: string                  // one-line action, shown collapsed
  urgency: 'now' | 'soon' | 'planned' | 'review'
  steps: string[]
  commands: RemediationCommand[]
  notes: string[]                  // context that changes priority (dev-only, publicly leaked, …)
  links: RemediationLink[]
}

// Version helpers

/**
 * Loose version comparison that works for semver, Maven, PEP 440 and Go
 * versions well enough to pick the highest "first patched version" across
 * several advisories. Numeric segments compare numerically, the rest as strings.
 */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split(/[.\-+_]/)
  const pb = b.replace(/^v/, '').split(/[.\-+_]/)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '0'
    const y = pb[i] ?? '0'
    const nx = Number(x)
    const ny = Number(y)
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) return nx - ny
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

// Dependabot

type PackageManager =
  | 'npm' | 'yarn' | 'pnpm'
  | 'pip' | 'poetry' | 'pipenv' | 'uv'
  | 'maven' | 'gradle'
  | 'go' | 'bundler' | 'cargo' | 'nuget' | 'composer' | 'actions' | 'other'

/** Work out the package manager from the ecosystem and the manifest/lockfile name. */
function detectManager(ecosystem: string, manifestPath: string): PackageManager {
  const file = manifestPath.split('/').pop()?.toLowerCase() ?? ''
  switch (ecosystem.toLowerCase()) {
    case 'npm':
      if (file === 'yarn.lock') return 'yarn'
      if (file === 'pnpm-lock.yaml') return 'pnpm'
      return 'npm'
    case 'pip':
      if (file === 'poetry.lock' || file === 'pyproject.toml') return 'poetry'
      if (file.startsWith('pipfile')) return 'pipenv'
      if (file === 'uv.lock') return 'uv'
      return 'pip'
    case 'maven':
      return file.endsWith('.gradle') || file.endsWith('.gradle.kts') || file.endsWith('.lockfile') ? 'gradle' : 'maven'
    case 'go': return 'go'
    case 'rubygems': return 'bundler'
    case 'rust': return 'cargo'
    case 'nuget': return 'nuget'
    case 'composer': return 'composer'
    case 'actions': return 'actions'
    default: return 'other'
  }
}

function manifestDir(manifestPath: string): string {
  const parts = manifestPath.split('/')
  parts.pop()
  return parts.join('/')
}

function hostname(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, '')
  } catch {
    return href
  }
}

/** Prefix a command with `cd <dir> &&` when the manifest isn't at the repo root. */
function inDir(dir: string, cmd: string): string {
  return dir ? `cd ${dir} && ${cmd}` : cmd
}

function upgradeCommands(
  manager: PackageManager,
  name: string,
  version: string,
  transitive: boolean,
  dir: string,
): RemediationCommand[] {
  const [group, artifact] = name.includes(':') ? name.split(':') : ['', name]
  switch (manager) {
    case 'npm':
      return transitive
        ? [
            { label: 'Find which package pulls it in', cmd: inDir(dir, `npm ls ${name}`) },
            { label: 'Try a lockfile-only refresh first', cmd: inDir(dir, `npm update ${name}`) },
            { label: 'If still vulnerable, force it via package.json "overrides"', cmd: `"overrides": { "${name}": "^${version}" }` },
          ]
        : [{ label: 'Upgrade', cmd: inDir(dir, `npm install ${name}@^${version}`) }]
    case 'yarn':
      return transitive
        ? [
            { label: 'Find which package pulls it in', cmd: inDir(dir, `yarn why ${name}`) },
            { label: 'Force it via package.json "resolutions"', cmd: `"resolutions": { "${name}": "^${version}" }` },
          ]
        : [{ label: 'Upgrade', cmd: inDir(dir, `yarn up ${name}@^${version}`) }]
    case 'pnpm':
      return transitive
        ? [
            { label: 'Find which package pulls it in', cmd: inDir(dir, `pnpm why ${name}`) },
            { label: 'Force it via package.json "pnpm.overrides"', cmd: `"pnpm": { "overrides": { "${name}": "^${version}" } }` },
          ]
        : [{ label: 'Upgrade', cmd: inDir(dir, `pnpm update ${name}@^${version}`) }]
    case 'pip':
      return [
        { label: 'Upgrade and pin in requirements', cmd: inDir(dir, `pip install "${name}>=${version}"`) },
        { label: 'Then update requirements.txt to', cmd: `${name}>=${version}` },
      ]
    case 'poetry':
      return transitive
        ? [{ label: 'Refresh the lockfile for this package', cmd: inDir(dir, `poetry update ${name}`) }]
        : [{ label: 'Upgrade', cmd: inDir(dir, `poetry add "${name}>=${version}"`) }]
    case 'pipenv':
      return [{ label: 'Upgrade', cmd: inDir(dir, `pipenv install "${name}>=${version}"`) }]
    case 'uv':
      return transitive
        ? [{ label: 'Refresh the lockfile for this package', cmd: inDir(dir, `uv lock --upgrade-package ${name}`) }]
        : [{ label: 'Upgrade', cmd: inDir(dir, `uv add "${name}>=${version}"`) }]
    case 'maven':
      return [
        { label: 'See where it comes from', cmd: inDir(dir, `mvn dependency:tree -Dincludes=${name}`) },
        transitive
          ? {
              label: 'Pin it in <dependencyManagement>',
              cmd: `<dependency>\n  <groupId>${group}</groupId>\n  <artifactId>${artifact}</artifactId>\n  <version>${version}</version>\n</dependency>`,
            }
          : { label: 'Bump the <version> in pom.xml to', cmd: version },
      ]
    case 'gradle':
      return [
        { label: 'See where it comes from', cmd: inDir(dir, `./gradlew dependencyInsight --dependency ${artifact}`) },
        transitive
          ? { label: 'Add a dependency constraint', cmd: `dependencies {\n  constraints {\n    implementation("${name}:${version}")\n  }\n}` }
          : { label: 'Bump the version in your build file to', cmd: `${name}:${version}` },
      ]
    case 'go':
      return [{ label: 'Upgrade', cmd: inDir(dir, `go get ${name}@v${version.replace(/^v/, '')} && go mod tidy`) }]
    case 'bundler':
      return [{ label: 'Upgrade', cmd: inDir(dir, `bundle update ${name} --conservative`) }]
    case 'cargo':
      return [{ label: 'Upgrade', cmd: inDir(dir, `cargo update -p ${name} --precise ${version}`) }]
    case 'nuget':
      return [{ label: 'Upgrade', cmd: inDir(dir, `dotnet add package ${name} --version ${version}`) }]
    case 'composer':
      return transitive
        ? [{ label: 'Upgrade with dependencies', cmd: inDir(dir, `composer update ${name} --with-dependencies`) }]
        : [{ label: 'Upgrade', cmd: inDir(dir, `composer require ${name}:^${version}`) }]
    case 'actions':
      return [{ label: 'Update the workflow step (pin to the release commit SHA)', cmd: `uses: ${name}@<sha-of-${version}> # ${version}` }]
    default:
      return []
  }
}

export function dependabotRemediation(alert: DependabotAlert): Remediation {
  const { dependency: dep, security_advisory: adv, security_vulnerability: vuln } = alert
  const name = dep.package.name
  const patched = vuln.first_patched_version?.identifier ?? null
  const manager = detectManager(dep.package.ecosystem, dep.manifest_path)
  const dir = manifestDir(dep.manifest_path)
  const transitive = dep.relationship === 'transitive'
  const devOnly = dep.scope === 'development'

  const notes: string[] = []
  if (devOnly) {
    notes.push('Development-only dependency: it is not shipped to production, but it can still affect CI and developer machines.')
  }
  if (adv.epss_percentage != null && adv.epss_percentage >= 0.1) {
    notes.push(`EPSS ${(adv.epss_percentage * 100).toFixed(1)}%: this has a high chance of being exploited in the wild. Prioritise it.`)
  }
  if (dep.relationship === 'unknown' || dep.relationship == null) {
    notes.push('GitHub could not tell whether this is a direct or transitive dependency. Check the manifest first.')
  }

  const links: RemediationLink[] = [
    { label: `Advisory ${adv.ghsa_id}`, href: `https://github.com/advisories/${adv.ghsa_id}` },
    { label: 'Alert on GitHub', href: alert.html_url },
    ...adv.references
      .filter((u) => /^https?:\/\//.test(u) && !u.includes(adv.ghsa_id))
      .slice(0, 3)
      .map((href) => ({ label: hostname(href), href })),
  ]

  const urgency: Remediation['urgency'] =
    adv.severity === 'critical' || (adv.severity === 'high' && !devOnly) ? 'now'
      : adv.severity === 'high' || adv.severity === 'medium' ? 'soon'
      : 'planned'

  if (!patched) {
    return {
      summary: 'No patched version yet. Mitigate, replace, or accept the risk.',
      urgency: urgency === 'now' ? 'now' : 'review',
      steps: [
        'Read the advisory for workarounds, such as a config flag or avoiding the affected API.',
        `Check whether your code actually reaches the vulnerable functionality in ${name}.`,
        `If it does, consider replacing ${name} with a maintained alternative, or removing it.`,
        'If it is not exploitable in your usage, dismiss the alert on GitHub with a reason ("Tolerable risk" or "Vulnerable code not used") so it does not hide new alerts.',
        'Watch the advisory. Dependabot will raise a PR once a fix is published, if security updates are enabled.',
      ],
      commands: manager === 'npm' ? [{ label: 'See what depends on it', cmd: inDir(dir, `npm ls ${name}`) }] : [],
      notes,
      links,
    }
  }

  const steps: string[] = []
  if (transitive) {
    steps.push(`${name} is a transitive dependency. Find the direct dependency that pulls it in and upgrade that first; that is the cleanest fix.`)
    steps.push(`If no release of the parent includes ${name} ≥ ${patched}, force the version with an override/resolution/constraint, then run your tests.`)
  } else {
    steps.push(`Upgrade ${name} to ${patched} or later in ${dep.manifest_path}.`)
  }
  steps.push('Run tests, then open a PR. The alert closes automatically once the fix is merged to the default branch.')
  steps.push('Or let Dependabot do it: enable "Dependabot security updates" and it will open a PR for this alert.')

  return {
    summary: transitive
      ? `Get ${name} to ≥ ${patched} (transitive: upgrade the parent or add an override)`
      : `Upgrade ${name} to ≥ ${patched}`,
    urgency,
    steps,
    commands: upgradeCommands(manager, name, patched, transitive, dir),
    notes,
    links: [
      ...links,
      { label: 'Enable Dependabot security updates', href: `https://github.com/${alert.repo}/settings/security_analysis` },
    ],
  }
}

/** One line of a repo's Dependabot fix plan: a single upgrade that clears one or more alerts. */
export interface FixPlanItem {
  key: string
  name: string
  ecosystem: string
  manifest_path: string
  targetVersion: string | null   // highest first_patched_version across the alerts, null if none patched
  unpatchedCount: number         // alerts for this package with no fix yet
  alerts: DependabotAlert[]
  worstSeverity: DependabotAlert['security_advisory']['severity']
}

const DEP_SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const

/**
 * Group alerts by package + manifest so each line is one upgrade.
 * Several advisories against the same package usually collapse into a single
 * bump to the highest patched version.
 */
export function buildFixPlan(alerts: DependabotAlert[]): FixPlanItem[] {
  const groups = new Map<string, FixPlanItem>()
  for (const a of alerts) {
    const key = `${a.dependency.package.ecosystem}|${a.dependency.package.name}|${a.dependency.manifest_path}`
    let item = groups.get(key)
    if (!item) {
      item = {
        key,
        name: a.dependency.package.name,
        ecosystem: a.dependency.package.ecosystem,
        manifest_path: a.dependency.manifest_path,
        targetVersion: null,
        unpatchedCount: 0,
        alerts: [],
        worstSeverity: a.security_advisory.severity,
      }
      groups.set(key, item)
    }
    item.alerts.push(a)
    const patched = a.security_vulnerability.first_patched_version?.identifier
    if (patched) {
      if (!item.targetVersion || compareVersions(patched, item.targetVersion) > 0) item.targetVersion = patched
    } else {
      item.unpatchedCount++
    }
    if (DEP_SEVERITY_RANK[a.security_advisory.severity] < DEP_SEVERITY_RANK[item.worstSeverity]) {
      item.worstSeverity = a.security_advisory.severity
    }
  }
  return [...groups.values()].sort(
    (a, b) =>
      DEP_SEVERITY_RANK[a.worstSeverity] - DEP_SEVERITY_RANK[b.worstSeverity] ||
      b.alerts.length - a.alerts.length,
  )
}

// Code scanning

/** Fix advice for rules whose ID we recognise (CodeQL's GitHub Actions queries in particular). */
const RULE_ADVICE: { match: RegExp; summary: string; steps: string[]; commands?: RemediationCommand[] }[] = [
  {
    match: /^actions\/missing-workflow-permissions$/,
    summary: 'Add an explicit, least-privilege permissions block to the workflow',
    steps: [
      'Without a permissions block, GITHUB_TOKEN gets the repo or org default, which is often read/write on everything.',
      'Add a top-level permissions block with read-only access, then grant extra scopes per job only where needed.',
    ],
    commands: [{ label: 'Add near the top of the workflow', cmd: 'permissions:\n  contents: read' }],
  },
  {
    match: /^actions\/unpinned-tag$/,
    summary: 'Pin the third-party action to a full commit SHA',
    steps: [
      'Tags like @v4 can be moved by the action author (or an attacker who compromises them) to point at different code.',
      'Replace the tag with the full 40-character commit SHA and keep the tag as a comment. Renovate and Dependabot will keep it updated.',
    ],
    commands: [{ label: 'Example', cmd: 'uses: actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd # v6' }],
  },
  {
    match: /^actions\/(code-injection|command-injection)/,
    summary: 'Pass untrusted ${{ }} values through env vars instead of inlining them in run:',
    steps: [
      'Expressions like ${{ github.event.pull_request.title }} are pasted into the shell script before it runs, so a crafted title can run arbitrary commands.',
      'Move the expression into an env: entry and reference it as a quoted shell variable.',
    ],
    commands: [{
      label: 'Safe pattern',
      cmd: 'env:\n  PR_TITLE: ${{ github.event.pull_request.title }}\nrun: echo "$PR_TITLE"',
    }],
  },
  {
    match: /^actions\/untrusted-checkout/,
    summary: 'Don’t check out and run PR code in a privileged workflow',
    steps: [
      'pull_request_target and workflow_run run with secrets and a write token. Checking out the PR head there lets a fork run code with those privileges.',
      'Use the pull_request trigger for building and testing PR code. If you need privileges, split into an unprivileged build job and a privileged job that only consumes artifacts.',
    ],
  },
  {
    match: /^actions\/(cache-poisoning|artifact-poisoning)/,
    summary: 'Don’t trust caches or artifacts produced by untrusted runs',
    steps: [
      'A fork PR can write a cache or artifact that a later privileged run restores and executes.',
      'Scope caches by trusted ref, verify artifact contents before using them, and avoid restoring PR-produced caches in release or deploy workflows.',
    ],
  },
  {
    match: /^actions\/excessive-secrets-exposure$/,
    summary: 'Reference only the secrets the step needs',
    steps: ['Replace toJSON(secrets) or secrets[...] dynamic access with explicit secrets.NAME references, so only those secrets are loaded into the runner.'],
  },
]

/** Generic advice keyed by CWE number, picked up from tags like "external/cwe/cwe-079". */
const CWE_ADVICE: Record<number, { title: string; fix: string }> = {
  20:   { title: 'Improper input validation', fix: 'Validate input against an allowlist (type, length, format) at the trust boundary before using it.' },
  22:   { title: 'Path traversal', fix: 'Resolve the path and check that it stays under the intended base directory. Reject "..", absolute paths and symlinks escaping the root.' },
  23:   { title: 'Relative path traversal', fix: 'Resolve the path and check that it stays under the intended base directory before opening it.' },
  78:   { title: 'OS command injection', fix: 'Avoid the shell: call the program with an argument array (execFile/spawn, subprocess with a list) and never concatenate user input into command strings.' },
  79:   { title: 'Cross-site scripting', fix: 'Let the framework escape output (avoid dangerouslySetInnerHTML / innerHTML). If raw HTML is required, sanitise it with a vetted library such as DOMPurify.' },
  89:   { title: 'SQL injection', fix: 'Use parameterised queries or the ORM’s query builder. Never build SQL by string concatenation.' },
  94:   { title: 'Code injection', fix: 'Never pass user-controlled data to eval/Function/exec-style APIs. Use a data format (JSON) or a fixed dispatch table instead.' },
  116:  { title: 'Improper output encoding', fix: 'Encode for the exact output context (HTML, attribute, URL, shell, log) using a library rather than hand-written escaping.' },
  117:  { title: 'Log injection', fix: 'Strip or encode newlines and control characters from user data before logging, or use structured logging.' },
  134:  { title: 'Format string injection', fix: 'Use a constant format string and pass user data as arguments.' },
  209:  { title: 'Stack trace exposure', fix: 'Return a generic error to clients and log the details server-side.' },
  295:  { title: 'Improper certificate validation', fix: 'Remove rejectUnauthorized:false / verify=False / InsecureSkipVerify. Install the right CA bundle instead.' },
  312:  { title: 'Cleartext storage of sensitive data', fix: 'Don’t store secrets or PII in plaintext. Encrypt at rest or avoid storing them.' },
  327:  { title: 'Broken or risky crypto', fix: 'Replace DES/RC4/ECB/MD5/SHA-1 with modern primitives (AES-GCM, SHA-256+, libsodium).' },
  328:  { title: 'Weak hash', fix: 'Use SHA-256 or better for integrity, and bcrypt/scrypt/argon2 for passwords.' },
  338:  { title: 'Weak random', fix: 'Use a CSPRNG (crypto.randomBytes / secrets module / SecureRandom) for tokens, IDs and keys.' },
  352:  { title: 'CSRF', fix: 'Require a CSRF token or SameSite cookies on state-changing requests.' },
  359:  { title: 'Exposure of private information', fix: 'Don’t log or return PII. Mask or omit it.' },
  400:  { title: 'Resource exhaustion', fix: 'Bound input sizes, add timeouts and rate limits.' },
  502:  { title: 'Unsafe deserialization', fix: 'Don’t deserialize untrusted data with pickle, Java serialization or YAML load. Use JSON or a safe loader with a strict schema.' },
  601:  { title: 'Open redirect', fix: 'Only redirect to relative paths or an allowlist of hosts.' },
  611:  { title: 'XXE', fix: 'Disable external entity and DTD processing in the XML parser.' },
  730:  { title: 'Regular expression DoS', fix: 'Rewrite the regex to avoid nested or overlapping quantifiers, or cap the input length.' },
  770:  { title: 'Missing rate limiting', fix: 'Add rate limiting to the endpoint (per IP and per user).' },
  798:  { title: 'Hard-coded credentials', fix: 'Move the credential to a secret store or env var and rotate it. It is already in git history.' },
  829:  { title: 'Untrusted functionality inclusion', fix: 'Pin third-party code (actions, scripts, CDNs) to an immutable version or hash.' },
  918:  { title: 'Server-side request forgery', fix: 'Validate outbound URLs against a host allowlist and block internal/metadata IP ranges.' },
  1333: { title: 'Inefficient regular expression', fix: 'Rewrite the regex to avoid catastrophic backtracking, or cap the input length.' },
}

function cwesFromTags(tags: string[]): number[] {
  return tags
    .map((t) => /cwe-0*(\d+)$/i.exec(t)?.[1])
    .filter((n): n is string => !!n)
    .map(Number)
}

export function codeScanRemediation(alert: CodeScanAlert): Remediation {
  const steps: string[] = []
  const notes: string[] = []
  let summary = ''
  let commands: RemediationCommand[] = []

  const rule = RULE_ADVICE.find((r) => r.match.test(alert.rule.id))
  if (rule) {
    summary = rule.summary
    steps.push(...rule.steps)
    commands = rule.commands ?? []
  }

  // Rule-specific advice wins; otherwise fall back to what we know about the CWE(s)
  const cwes = cwesFromTags(alert.rule.tags)
  if (!rule) {
    const known = cwes.filter((c) => CWE_ADVICE[c])
    if (known.length) summary = CWE_ADVICE[known[0]].fix
    steps.push(...known.map((c) => `${CWE_ADVICE[c].title} (CWE-${c}): ${CWE_ADVICE[c].fix}`))
  }

  if (!summary) summary = alert.rule.description || 'Review the flagged code and apply the rule’s recommendation'

  const where = alert.location ? `${alert.location.path}:${alert.location.start_line}` : 'the flagged location'
  steps.push(`Open the alert to see the full data-flow path to ${where}. The fix usually belongs where untrusted data enters, not where it is used.`)
  steps.push('If Copilot Autofix is enabled for the repo, click "Generate fix" on the alert page for a suggested patch.')
  steps.push('Push the fix. The alert closes automatically on the next scan of the default branch.')
  steps.push('If it’s a false positive or test-only code, dismiss it on GitHub with that reason so the decision is recorded.')

  if (alert.ref && !/refs\/heads\/(main|master)$/.test(alert.ref)) {
    notes.push(`Found on ${alert.ref.replace('refs/heads/', '')}, not the default branch.`)
  }
  if (alert.location && /(^|\/)(test|tests|__tests__|spec|fixtures?)\//i.test(alert.location.path)) {
    notes.push('This is in test code. Lower risk, but confirm it never runs in production.')
  }

  const links: RemediationLink[] = [{ label: 'Alert on GitHub', href: alert.html_url }]
  if (alert.rule.help_uri) links.push({ label: 'Rule documentation', href: alert.rule.help_uri })
  for (const cwe of cwes.slice(0, 2)) {
    links.push({ label: `CWE-${cwe}`, href: `https://cwe.mitre.org/data/definitions/${cwe}.html` })
  }

  const sev = alert.rule.severity
  return {
    summary,
    urgency: sev === 'critical' || sev === 'error' ? 'now' : sev === 'high' ? 'soon' : sev === 'medium' ? 'planned' : 'review',
    steps,
    commands,
    notes,
    links,
  }
}

// Secret scanning

/** Where to revoke/rotate common secret types. Matched against secret_type. */
const SECRET_PROVIDERS: { match: RegExp; label: string; href: string }[] = [
  { match: /^github_(personal_access_token|oauth|ssh)/, label: 'GitHub tokens settings', href: 'https://github.com/settings/tokens' },
  { match: /^github_app/,                               label: 'GitHub Apps settings', href: 'https://github.com/settings/apps' },
  { match: /^aws_/,                                     label: 'AWS IAM security credentials', href: 'https://console.aws.amazon.com/iam/home#/security_credentials' },
  { match: /^(google|gcp)_/,                            label: 'Google Cloud credentials', href: 'https://console.cloud.google.com/apis/credentials' },
  { match: /^azure_/,                                   label: 'Azure portal', href: 'https://portal.azure.com' },
  { match: /^slack_/,                                   label: 'Slack apps', href: 'https://api.slack.com/apps' },
  { match: /^stripe_/,                                  label: 'Stripe API keys', href: 'https://dashboard.stripe.com/apikeys' },
  { match: /^npm_/,                                     label: 'npm access tokens', href: 'https://www.npmjs.com/settings/~/tokens' },
  { match: /^pypi_/,                                    label: 'PyPI API tokens', href: 'https://pypi.org/manage/account/token/' },
  { match: /^docker/,                                   label: 'Docker Hub access tokens', href: 'https://app.docker.com/settings/personal-access-tokens' },
  { match: /^openai_/,                                  label: 'OpenAI API keys', href: 'https://platform.openai.com/api-keys' },
  { match: /^anthropic_/,                               label: 'Anthropic Console keys', href: 'https://console.anthropic.com/settings/keys' },
]

export function secretScanRemediation(alert: SecretScanAlert): Remediation {
  const provider = SECRET_PROVIDERS.find((p) => p.match.test(alert.secret_type))
  const notes: string[] = []
  if (alert.publicly_leaked) notes.push('This secret was also found in a public location. Assume it has been harvested.')
  if (alert.push_protection_bypassed) notes.push('Push protection blocked this secret, but someone bypassed it. Follow up with the committer.')

  const steps = [
    `Revoke or rotate the ${alert.secret_type_display_name} at the provider${provider ? ` (${provider.label})` : ''}. Deleting the commit is not enough: the value stays in git history, forks and clones.`,
    'Issue a replacement and store it in a secret manager or GitHub Actions secrets, not in code. Update everything that used the old one.',
    `Check the provider’s audit/access logs for unexpected use since ${new Date(alert.created_at).toISOString().slice(0, 10)}.`,
    'Optionally purge the value from history with git filter-repo, but only after rotating it.',
    'Close the alert on GitHub as "Revoked".',
    'Enable push protection on the repo so future secrets are blocked before they land.',
  ]

  let summary: string
  let urgency: Remediation['urgency']
  if (alert.validity === 'active') {
    summary = 'Secret is still valid. Revoke it now.'
    urgency = 'now'
  } else if (alert.validity === 'inactive') {
    summary = 'Provider reports it is no longer valid. Confirm, then close as revoked.'
    urgency = 'review'
    steps.splice(0, 2, 'The provider reports this secret is no longer valid. Confirm it was intentionally revoked, not just expired and auto-renewed.')
  } else {
    summary = 'Validity unknown. Treat it as live and rotate it.'
    urgency = alert.publicly_leaked ? 'now' : 'soon'
  }

  const links: RemediationLink[] = [{ label: 'Alert on GitHub', href: alert.html_url }]
  if (provider) links.push({ label: provider.label, href: provider.href })
  links.push(
    { label: 'Resolving secret scanning alerts', href: 'https://docs.github.com/en/code-security/secret-scanning/managing-alerts-from-secret-scanning/resolving-alerts-from-secret-scanning' },
    { label: 'Removing sensitive data from history', href: 'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository' },
  )

  return {
    summary,
    urgency,
    steps,
    commands: [{ label: 'Find other occurrences in the working tree', cmd: 'git grep -n "<first few characters of the secret>"' }],
    notes,
    links,
  }
}
