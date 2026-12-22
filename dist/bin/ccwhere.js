#!/usr/bin/env node
import { listLiveSessions } from '../lib/sessions.js';
import { peekTranscript } from '../lib/transcript.js';
import { summarizeSession } from '../lib/summarize.js';
import { renderTable, timeAgo } from '../lib/format.js';
import { getSessionRows } from '../lib/data.js';
import { launchInteractive } from '../lib/tui.js';
function fail(msg) {
    process.stderr.write(`${msg}\n`);
    process.exit(1);
}
async function cmdList() {
    const rows = (await getSessionRows()).map((r) => ({
        name: r.session.name,
        cwd: r.session.cwd,
        status: r.session.status,
        lastActive: timeAgo(r.session.updatedAt ?? r.session.startedAt),
        doing: r.doing,
    }));
    process.stdout.write(renderTable(rows) + '\n');
}
async function cmdInteractive() {
    const resumeCmd = await launchInteractive();
    if (resumeCmd) {
        // Printed *after* the TUI tears down and hands the terminal back - a
        // clean line the user can copy, or that a wrapping shell function could
        // pipe straight into `eval`.
        console.log(resumeCmd);
    }
}
async function cmdShow(name) {
    const sessions = listLiveSessions();
    const s = sessions.find((x) => x.name === name);
    if (!s)
        fail(`No session named "${name}". Run "ccwhere" with no arguments to list them.`);
    console.log(`${s.name}  (${s.alive ? 'running' : 'not running - stale entry'})`);
    console.log(`  directory:  ${s.cwd}`);
    console.log(`  status:     ${s.status}`);
    console.log(`  pid:        ${s.pid}`);
    console.log(`  sessionId:  ${s.sessionId}`);
    console.log(`  started:    ${new Date(s.startedAt).toLocaleString()}`);
    if (s.updatedAt)
        console.log(`  updated:    ${new Date(s.updatedAt).toLocaleString()}`);
    const summary = await summarizeSession(s.cwd, s.sessionId);
    if (summary)
        console.log(`\n  summary:    ${summary}`);
    const t = peekTranscript(s.cwd, s.sessionId);
    console.log('\n--- transcript ---\n');
    if (t.firstUserMessage)
        console.log(`  started with:  ${t.firstUserMessage}`);
    if (t.lastMessage)
        console.log(`  most recent (${t.lastMessageRole}):  ${t.lastMessage}`);
    if (!t.firstUserMessage && !t.lastMessage)
        console.log('  (no messages found in transcript)');
}
function cmdResume(name) {
    const sessions = listLiveSessions();
    const s = sessions.find((x) => x.name === name);
    if (!s)
        fail(`No session named "${name}". Run "ccwhere" with no arguments to list them.`);
    console.log(`claude --resume ${s.sessionId}`);
}
function cmdHelp() {
    console.log(`ccwhere - see what every one of your Claude Code sessions is actually doing

Usage:
  ccwhere                 Interactive session browser (click or arrow keys) in a real
                           terminal; falls back to a plain table when piped/redirected
  ccwhere --list           Force the plain table even in a real terminal (for scripting)
  ccwhere show <name>     Full detail on one session (directory, status, context)
  ccwhere resume <name>   Print the real "claude --resume <sessionId>" command for a session
  ccwhere --help          Show this help
`);
}
async function main() {
    const [, , cmd, arg] = process.argv;
    switch (cmd) {
        case undefined:
            // Interactive by default in a real terminal; a piped/redirected
            // stdout (not a TTY) can't render a mouse-driven UI, so fall back to
            // the plain table - keeps `ccwhere | grep ...` etc. working.
            return process.stdout.isTTY ? cmdInteractive() : cmdList();
        case '--list':
            return cmdList();
        case 'show':
            if (!arg)
                fail('Usage: ccwhere show <session-name>');
            return cmdShow(arg);
        case 'resume':
            if (!arg)
                fail('Usage: ccwhere resume <session-name>');
            return cmdResume(arg);
        case '--help':
        case '-h':
        case 'help':
            return cmdHelp();
        default:
            fail(`Unknown command: ${cmd}\nRun "ccwhere --help" for usage.`);
    }
}
main().catch((err) => {
    process.stderr.write(`${err?.stack || err}\n`);
    process.exit(1);
});
