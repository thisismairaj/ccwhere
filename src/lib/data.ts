import { listLiveSessions, type SessionInfo } from './sessions.js'
import { peekTranscript } from './transcript.js'
import { summarizeSession } from './summarize.js'

export interface SessionRow {
  session: SessionInfo
  doing: string
}

// The one-line "what it's doing" for a session: a real LLM-generated
// summary when ANTHROPIC_API_KEY is set (cached - see summarize.ts, so
// this is only a real API call the first time a session's transcript grows
// since it was last summarized). Falls back to a plain peek at the
// session's own most-recent message when there's no key configured, or the
// call fails for any reason - ccwhere still works either way.
async function describeSession(s: SessionInfo): Promise<string> {
  const llmSummary = await summarizeSession(s.cwd, s.sessionId)
  if (llmSummary) return llmSummary

  const t = peekTranscript(s.cwd, s.sessionId)
  if (t.lastMessage) return t.lastMessage
  if (t.firstUserMessage) return `(started) ${t.firstUserMessage}`
  return '(no messages found)'
}

export async function getSessionRows(): Promise<SessionRow[]> {
  const sessions = listLiveSessions().filter((s) => s.alive)
  const rows = await Promise.all(
    sessions.map(async (session) => ({ session, doing: await describeSession(session) }))
  )
  return rows
}
