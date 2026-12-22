import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import spawn from 'cross-spawn'
import { extractRecentMessages, transcriptMtimeMs } from './transcript.js'

const MODEL = 'claude-haiku-4-5-20251001' // fast, cheap - this only needs one short sentence back
const TIMEOUT_MS = 15_000

interface CacheEntry {
  summary: string
  transcriptMtimeMs: number
}

function cacheDir(): string {
  return path.join(os.homedir(), '.ccwhere', 'cache')
}

function cachePath(sessionId: string): string {
  return path.join(cacheDir(), `${sessionId}.json`)
}

function readCache(sessionId: string): CacheEntry | null {
  try {
    return JSON.parse(fs.readFileSync(cachePath(sessionId), 'utf8'))
  } catch {
    return null
  }
}

function writeCache(sessionId: string, entry: CacheEntry): void {
  try {
    fs.mkdirSync(cacheDir(), { recursive: true })
    fs.writeFileSync(cachePath(sessionId), JSON.stringify(entry), 'utf8')
  } catch {
    // caching is a pure optimization - a failed write just means next run
    // calls the CLI again, never worth failing the whole command over
  }
}

// Runs a prompt through the user's own, already-installed-and-logged-in
// `claude` CLI in headless mode - no separate API key needed, since anyone
// running ccwhere already has Claude Code set up. `--no-session-persistence`
// keeps these one-off calls out of ~/.claude/sessions and ~/.claude/projects,
// so they never show up as phantom sessions in ccwhere's own listing.
// Uses cross-spawn (not node:child_process directly) to resolve `claude`'s
// Windows .cmd shim safely - Node's own shell:true workaround for that same
// problem concatenates argv unescaped and is deprecated (DEP0190) for it.
// Resolves to null - never rejects - on a missing binary, a non-zero exit,
// empty output, or a hang (killed after TIMEOUT_MS); callers fall back to
// plain transcript peeking in every one of those cases.
function runClaudeHeadless(prompt: string): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (result: string | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    const child = spawn(
      'claude',
      ['-p', '--model', MODEL, '--no-session-persistence', '--output-format', 'text'],
      { stdio: ['pipe', 'pipe', 'ignore'] }
    )

    const timer = setTimeout(() => {
      child.kill()
      finish(null)
    }, TIMEOUT_MS)

    let out = ''
    // Non-null: guaranteed by the explicit 'pipe' stdio config above - the
    // cross-spawn type signature just doesn't narrow on it like node:child_process's does.
    child.stdout!.on('data', (chunk) => {
      out += chunk
    })
    child.on('error', () => finish(null)) // e.g. `claude` not on PATH
    child.on('close', (code) => {
      finish(code === 0 && out.trim() ? out.trim() : null)
    })

    child.stdin!.write(prompt)
    child.stdin!.end()
  })
}

// An LLM-written one-line summary of what a session is actually doing,
// cached on disk per session and only regenerated when the transcript has
// actually grown since the last summary (same mtime = same cached line, no
// repeat call - matters since every bare `ccwhere` would otherwise
// re-summarize every running session on every launch).
//
// Returns null - never throws - when there's nothing in the transcript yet
// to summarize or the `claude` CLI call fails for any reason; callers fall
// back to plain transcript peeking in both cases, so ccwhere still works
// with zero configuration, just with a plainer summary.
export async function summarizeSession(cwd: string, sessionId: string): Promise<string | null> {
  const mtime = transcriptMtimeMs(cwd, sessionId)
  if (mtime === null) return null

  const cached = readCache(sessionId)
  if (cached && cached.transcriptMtimeMs === mtime) return cached.summary

  const recent = extractRecentMessages(cwd, sessionId)
  if (!recent) return null

  const prompt = `Summarize what's actually happening in this Claude Code session, in one short sentence (under 20 words). Be concrete and specific about the real task/topic - not generic filler like "the user is working on a project." Recent conversation:\n\n${recent}`

  const summary = await runClaudeHeadless(prompt)
  if (!summary) return null

  writeCache(sessionId, { summary, transcriptMtimeMs: mtime })
  return summary
}
