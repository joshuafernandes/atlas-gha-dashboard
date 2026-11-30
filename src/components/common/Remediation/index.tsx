//
// Expandable "How to fix" panel shown under each security alert row.
//
// Collapsed: a single line with the urgency and the remediation summary.
// Expanded:  notes, ordered steps, copy-pasteable commands and links.
// The guidance itself is computed in lib/remediation.ts.
//

'use client'

import { useState } from 'react'
import { Check, ChevronRight, Copy, ExternalLink, Wrench } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Remediation } from '@/lib/remediation'

const URGENCY_STYLES: Record<Remediation['urgency'], { label: string; className: string }> = {
  now:     { label: 'Fix now',   className: 'bg-red-600/20 text-red-500 border-red-500/30' },
  soon:    { label: 'Fix soon',  className: 'bg-orange-500/20 text-orange-400 border-orange-400/30' },
  planned: { label: 'Plan fix',  className: 'bg-blue-500/20 text-blue-400 border-blue-400/30' },
  review:  { label: 'Review',    className: 'bg-muted text-muted-foreground border-border' },
}

function CopyableCommand({ label, cmd }: { label: string; cmd: string }) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cmd)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard API unavailable (e.g. non-HTTPS) — the text is still selectable
    }
  }

  return (
    <div className="space-y-1">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <div className="group relative">
        <pre className="overflow-x-auto rounded border border-border bg-muted/60 px-2.5 py-1.5 pr-8 text-[11px] font-mono whitespace-pre">
          {cmd}
        </pre>
        <button
          type="button"
          onClick={copy}
          className="absolute right-1.5 top-1.5 rounded p-0.5 text-muted-foreground opacity-60 hover:opacity-100 hover:bg-muted"
          aria-label="Copy to clipboard"
        >
          {copied ? <Check className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3" />}
        </button>
      </div>
    </div>
  )
}

export function RemediationPanel({
  remediation,
  extra,
}: {
  remediation: Remediation
  /** Optional tool-provided guidance (e.g. a code scanning rule's help text) */
  extra?: { title: string; body: string } | null
}) {
  const [open, setOpen] = useState(false)
  const urgency = URGENCY_STYLES[remediation.urgency]

  return (
    <div className="pt-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground transition-colors"
        aria-expanded={open}
      >
        <ChevronRight className={cn('h-3 w-3 shrink-0 transition-transform', open && 'rotate-90')} />
        <Wrench className="h-3 w-3 shrink-0 opacity-70" />
        <span className={cn('shrink-0 rounded border px-1.5 py-px text-[10px] font-medium', urgency.className)}>
          {urgency.label}
        </span>
        <span className="truncate">{remediation.summary}</span>
      </button>

      {open && (
        <div className="mt-2 ml-4 space-y-3 rounded-md border border-border bg-muted/20 p-3 text-xs">
          {remediation.notes.length > 0 && (
            <ul className="space-y-1">
              {remediation.notes.map((n) => (
                <li key={n} className="rounded border border-yellow-500/30 bg-yellow-500/10 px-2 py-1 text-yellow-600 dark:text-yellow-400">
                  {n}
                </li>
              ))}
            </ul>
          )}

          <ol className="list-decimal space-y-1 pl-4 marker:text-muted-foreground">
            {remediation.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>

          {remediation.commands.length > 0 && (
            <div className="space-y-2">
              {remediation.commands.map((c) => (
                <CopyableCommand key={c.label + c.cmd} label={c.label} cmd={c.cmd} />
              ))}
            </div>
          )}

          {extra?.body && (
            <details className="rounded border border-border bg-background/50">
              <summary className="cursor-pointer px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground">
                {extra.title}
              </summary>
              <div className="max-h-72 overflow-y-auto border-t border-border px-2.5 py-2 text-[11px] whitespace-pre-wrap text-muted-foreground">
                {extra.body}
              </div>
            </details>
          )}

          {remediation.links.length > 0 && (
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {remediation.links.map((l) => (
                <a
                  key={l.href + l.label}
                  href={l.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-500 hover:underline"
                >
                  {l.label}
                  <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
