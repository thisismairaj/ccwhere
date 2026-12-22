import blessed from 'neo-blessed';
import { getSessionRows } from './data.js';
import { peekTranscript } from './transcript.js';
import { timeAgo } from './format.js';
// Hex, for box-level `style: {fg/bg/border}` properties - those go through
// blessed's direct color-object resolution and render correctly everywhere
// this was tested. Kept close to the project family's thumbnail palette.
const PALETTE = {
    bg: '#0d1117',
    panel: '#1c2128',
    border: '#30363d',
    text: '#c9d1d9',
    dim: '#6e7681',
    green: '#2ea043',
    amber: '#e3b341',
};
// Named ANSI colors, for INLINE {tag}text{/tag} content strings specifically
// - confirmed by reading neo-blessed's own tag parser (element.js/program.js)
// that inline hex tags get quantized through a 256-color reduction step that
// doesn't render reliably on every terminal; named colors skip that path
// entirely and map straight to standard, guaranteed-correct ANSI codes.
const TAG = {
    dim: 'grey',
    amber: 'yellow',
    green: 'green',
    text: 'white',
    red: 'red',
    yellowDot: 'yellow',
};
function tag(color, text) {
    return `{${color}-fg}${text}{/${color}-fg}`;
}
function statusDot(status) {
    const color = status === 'busy' ? TAG.amber : status === 'shell' ? TAG.green : TAG.dim;
    return tag(color, '●');
}
// Launches an interactive, mouse-and-keyboard-navigable session browser.
// Resolves with a "resume command" string if the user chose to resume a
// session (printed to real stdout *after* the screen tears down, since
// blessed owns the terminal while it's running), or null if they just quit.
export async function launchInteractive() {
    // getSessionRows() may make real (cached-after-first-time) API calls for
    // an LLM summary, so this can take a moment the first time a session's
    // transcript has grown since it was last summarized - a quick line here
    // beats a silent, unexplained pause before the screen appears.
    process.stdout.write('Loading session summaries…\n');
    const rows = await getSessionRows();
    return new Promise((resolve) => {
        const screen = blessed.screen({
            smartCSR: true,
            mouse: true,
            title: 'ccwhere',
            fullUnicode: true,
            style: { bg: PALETTE.bg },
        });
        let resumeTarget = null;
        // A fake terminal-window chrome bar - traffic-light dots + title - the
        // same opening motif as every thumbnail in this project family, so the
        // TUI reads as part of the same visual identity instead of a generic
        // blessed app.
        const chrome = blessed.box({
            top: 0,
            left: 0,
            width: '100%',
            height: 1,
            tags: true,
            content: `  ${tag(TAG.red, '●')} ${tag(TAG.yellowDot, '●')} ${tag(TAG.green, '●')}   ${tag(TAG.amber, '{bold}ccwhere{/bold}')} ${tag(TAG.dim, '— your Claude Code sessions')}`,
            style: { bg: PALETTE.bg },
        });
        // Computed once and reused as a plain number for layout below it -
        // reading `list.height` back off the widget (a getter that calls
        // `_getHeight()`) throws until the element has an attached parent/
        // screen to resolve against, which it doesn't yet at construction time.
        const listTop = 2;
        const listHeight = rows.length === 0 ? 3 : Math.min(rows.length + 2, 10);
        const detailTop = listTop + listHeight + 1;
        const list = blessed.list({
            top: listTop,
            left: 0,
            width: '100%',
            height: listHeight,
            border: { type: 'line' },
            label: ' SESSIONS ',
            tags: true,
            padding: { left: 1, right: 1 },
            style: {
                bg: PALETTE.panel,
                border: { fg: PALETTE.border },
                selected: { bg: PALETTE.border, fg: PALETTE.amber, bold: true },
                item: { fg: PALETTE.text },
            },
            keys: true,
            mouse: true,
            items: rows.length === 0
                ? ['No running Claude Code sessions found.']
                : rows.map((r) => listLine(r)),
        });
        const detail = blessed.box({
            top: detailTop,
            left: 0,
            width: '100%',
            height: `100%-${detailTop + 4}`,
            border: { type: 'line' },
            label: ' DETAILS ',
            padding: { left: 1, right: 1, top: 0, bottom: 0 },
            style: { bg: PALETTE.panel, fg: PALETTE.text, border: { fg: PALETTE.border } },
            content: rows.length ? detailText(rows[0]) : 'Nothing to show.',
            scrollable: true,
            alwaysScroll: true,
            tags: true,
        });
        const hint = blessed.box({
            bottom: 3,
            left: 1,
            width: '100%-2',
            height: 1,
            tags: true,
            content: tag(TAG.dim, '↑↓ navigate  ·  enter/r resume  ·  q quit'),
            style: { bg: PALETTE.bg },
        });
        const resumeBtn = blessed.button({
            bottom: 0,
            left: 1,
            width: 20,
            height: 3,
            content: 'Resume session',
            border: { type: 'line' },
            style: {
                fg: PALETTE.bg,
                bg: PALETTE.green,
                bold: true,
                border: { fg: PALETTE.green },
                focus: { bg: PALETTE.amber, border: { fg: PALETTE.amber } },
                hover: { bg: PALETTE.amber, border: { fg: PALETTE.amber } },
            },
            mouse: true,
            align: 'center',
        });
        const quitBtn = blessed.button({
            bottom: 0,
            left: 23,
            width: 12,
            height: 3,
            content: 'Quit',
            border: { type: 'line' },
            style: {
                fg: PALETTE.dim,
                bg: PALETTE.bg,
                border: { fg: PALETTE.border },
                focus: { fg: PALETTE.amber, border: { fg: PALETTE.amber } },
                hover: { fg: PALETTE.amber, border: { fg: PALETTE.amber } },
            },
            mouse: true,
            align: 'center',
        });
        screen.append(chrome);
        screen.append(list);
        screen.append(detail);
        screen.append(hint);
        screen.append(resumeBtn);
        screen.append(quitBtn);
        function currentRow() {
            const idx = list.selected ?? 0;
            return rows[idx];
        }
        function refreshDetail() {
            const row = currentRow();
            detail.setContent(row ? detailText(row) : 'Nothing to show.');
            screen.render();
        }
        list.on('select item', refreshDetail);
        list.on('keypress', () => setTimeout(refreshDetail, 0));
        function doResume() {
            const row = currentRow();
            if (row)
                resumeTarget = `claude --resume ${row.session.sessionId}`;
            screen.destroy();
            resolve(resumeTarget);
        }
        function doQuit() {
            screen.destroy();
            resolve(null);
        }
        resumeBtn.on('press', doResume);
        quitBtn.on('press', doQuit);
        screen.key(['q', 'C-c', 'escape'], doQuit);
        screen.key(['r'], doResume);
        list.key(['enter'], doResume);
        list.focus();
        refreshDetail();
        screen.render();
    });
}
function listLine(r) {
    const s = r.session;
    // Pad on the *visible* plain text first ("● name"), then wrap in color
    // tags - padEnd on an already-tagged string would count the invisible
    // {color-fg}...{/color-fg} markup as real characters and break alignment.
    const visiblePrefix = `● ${s.name}`;
    const padded = visiblePrefix.padEnd(40);
    const trailingSpaces = padded.slice(visiblePrefix.length);
    const coloredPrefix = `${statusDot(s.status)} ${tag(TAG.text, s.name)}`;
    const timeCol = timeAgo(s.updatedAt ?? s.startedAt);
    return `${coloredPrefix}${trailingSpaces}${tag(TAG.dim, timeCol)}`;
}
function detailText(r) {
    const s = r.session;
    const lines = [
        `${tag(TAG.amber, '{bold}' + s.name + '{/bold}')}  ${tag(TAG.dim, `(${s.status})`)}`,
        '',
        `${tag(TAG.dim, 'directory')}   ${s.cwd}`,
        `${tag(TAG.dim, 'pid')}         ${s.pid}`,
        `${tag(TAG.dim, 'sessionId')}   ${s.sessionId}`,
        `${tag(TAG.dim, 'started')}     ${new Date(s.startedAt).toLocaleString()}`,
        s.updatedAt ? `${tag(TAG.dim, 'updated')}     ${new Date(s.updatedAt).toLocaleString()}` : '',
        '',
    ];
    const t = peekTranscript(s.cwd, s.sessionId);
    lines.push(tag(TAG.amber, 'TRANSCRIPT'), '');
    if (t.firstUserMessage)
        lines.push(`${tag(TAG.dim, 'started with')}  ${t.firstUserMessage}`);
    if (t.lastMessage)
        lines.push(`${tag(TAG.dim, `most recent (${t.lastMessageRole})`)}  ${t.lastMessage}`);
    if (!t.firstUserMessage && !t.lastMessage)
        lines.push(tag(TAG.dim, '(no messages found)'));
    return lines.filter((l) => l !== undefined).join('\n');
}
