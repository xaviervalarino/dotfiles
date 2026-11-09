import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, run, shared, setShared, openOverlay, nextCommand } from "herdr";

// The folder the focused pane is in.
function place() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
// The checkout Changes and Files show: null (the focused pane's) or { from, path, pinned }, shared
// with my-files. `from` is the place it was chosen in; the entry applies only while focus stays
// there, and a stale one is ignored, never cleared from render. pinned: picked by the person;
// unpinned: auto-follow's pick while the focused pane's own worktree has no changes.
const CHECKOUT = "my-checkout";
const checkout = (from = JSON.stringify(place())) => { const entry = shared(CHECKOUT); return entry?.from === from ? entry : null; };
// setShared re-renders every mod and is persisted, so it runs only on a real change.
// Entries are written with keys in the order { from, path, pinned }, so the string compare is exact.
function setCheckout(value) { if (JSON.stringify(shared(CHECKOUT) ?? null) !== JSON.stringify(value)) setShared(CHECKOUT, value); }
function location() {
  const base = place(), entry = checkout(JSON.stringify(base));
  return entry ? { cwd: entry.path, on: base.on } : base;
}
// The worktree holding `cwd`: the deepest one, since a worktree can sit inside another.
function homeOf(worktrees, cwd) {
  return worktrees.filter((w) => cwd === w.path || cwd?.startsWith(w.path + "/")).sort((a, b) => b.path.length - a.path.length)[0];
}
// What a scan writes: an unpinned entry, null, or undefined to leave the shared value alone.
// A pin always wins; nothing is written while `holding` (a commit message, a commit running).
function autoCheckout(entry, from, cwd, worktrees, ranks, holding) {
  if (entry?.pinned || holding) return undefined;
  const dirty = ranks.filter((r) => r.count).sort((a, b) => b.heat - a.heat || b.count - a.count);
  const home = homeOf(worktrees, cwd), held = entry ? dirty.find((r) => r.path === entry.path) : null;
  const next = home && !ranks.find((r) => r.path === home.path)?.count ? (held && held.heat >= dirty[0].heat ? held : dirty[0]) : null;
  return next ? { from, path: next.path, pinned: false } : entry ? null : undefined;
}
// Worktrees with changes first, hottest on top; the rest keep git's order.
function ranked(worktrees, ranks) {
  const rank = (w) => ranks?.get(w.path) ?? { count: 0, heat: 0 };
  return [...worktrees].sort((a, b) => Boolean(rank(b).count) - Boolean(rank(a).count) || rank(b).heat - rank(a).heat || rank(b).count - rank(a).count);
}
// The worktree with changes after `root` in ranked order, wrapping; the first one when `root` is clean.
function nextDirty(ordered, ranks, root) {
  const dirty = ordered.filter((w) => ranks?.get(w.path)?.count);
  return dirty.length ? dirty[(dirty.findIndex((w) => w.path === root) + 1) % dirty.length] : null;
}
// Frecency of a worktree's changes: each scan that finds them different from the last adds 1,
// and the total halves every 15 minutes. The first scan of a worktree only records it.
const HALF_LIFE = 15 * 60 * 1000;
const seen = new Map();
// The copy that opened the discard dialog; only it acts on the answer.
let asker = null;
const heat = (entry, now) => entry.score * 0.5 ** ((now - entry.at) / HALF_LIFE);
const key = () => JSON.stringify(location());
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const STATUS = ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"];
const countLines =(text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;

// Syntax colors for diff rows, one line at a time. A hunk starts mid-file, so a line
// inside a multi-line comment or string is colored as code.
const words = (list) => new Set(list.split(" "));
const HASH = String.raw`(?<!\S)#`;
const LANGS = {
  js: { line: "//", block: true, words: words("const let var function return if else for while do switch case break continue new delete typeof instanceof in of class extends implements interface type enum import export from default async await yield try catch finally throw this super static public private protected readonly as satisfies keyof void") },
  go: { line: "//", block: true, words: words("func package import return if else for range switch case default break continue go defer chan map struct interface type var const select fallthrough") },
  rs: { line: "//", block: true, words: words("fn let mut pub use mod struct enum impl trait for while loop if else match return self Self crate super where as in ref move async await dyn const static unsafe type break continue") },
  css: { block: true, words: words("") },
  py: { line: HASH, words: words("def class return if elif else for while in not and or is import from as with try except finally raise lambda yield async await pass break continue global nonlocal assert del self") },
  lua: { line: "--", words: words("local function return if then else elseif end for while do repeat until in and or not break goto") },
  sh: { line: HASH, words: words("if then else elif fi for while until do done case esac in function return local export readonly declare set unset exit") },
  conf: { line: HASH, words: words("") },
};
const EXT = { ts: "js", tsx: "js", js: "js", jsx: "js", mjs: "js", cjs: "js", json: "js", jsonc: "js", go: "go", rs: "rs", css: "css", scss: "css",
  py: "py", lua: "lua", sh: "sh", bash: "sh", zsh: "sh", toml: "conf", yaml: "conf", yml: "conf" };
const CONSTANTS = words("true false null undefined nil None True False NaN");
const STRING = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|` + "`(?:\\\\.|[^`\\\\])*`";
function pattern(lang) {
  const comment = [lang.line && `${lang.line}.*`, lang.block && String.raw`/\*.*?(?:\*/|$)`].filter(Boolean).join("|");
  return new RegExp(`(?<c>${comment})|(?<s>${STRING})|(?<n>\\b\\d[\\w.]*)|(?<w>[A-Za-z_$][\\w$]*)`, "g");
}
// [text, kind] pieces: c comment, s string, n number, k keyword, o constant, f function, t type; no kind is plain.
function tokenize(text, lang) {
  const out = []; let at = 0;
  const add = (s, kind) => {
    const last = out[out.length - 1];
    if (!kind && last && !last[1]) last[0] += s; else if (s) out.push([s, kind]);
  };
  for (const m of text.matchAll(lang.re ??= pattern(lang))) {
    const g = m.groups, s = m[0], end = m.index + s.length;
    add(text.slice(at, m.index));
    add(s, g.c !== undefined ? "c" : g.s !== undefined ? "s" : g.n !== undefined ? "n"
      : lang.words.has(s) ? "k" : CONSTANTS.has(s) || /^[A-Z][A-Z0-9_]+$/.test(s) ? "o" : text[end] === "(" ? "f" : /^[A-Z]/.test(s) ? "t" : undefined);
    at = end;
  }
  add(text.slice(at));
  return out;
}

// Numbers each diff line once, so a frame only draws the rows on screen.
// `at` is the line in the current file a click opens; a removed line opens where it was.
// Lines over 500 characters (minified code) stay uncolored.
function diffRows(lines, lang) {
  const code = (row) => lang && row.text.length <= 500 ? { ...row, spans: tokenize(row.text, lang) } : row;
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", at: Math.max(1, next), text: line }; }
    const kind = line[0];
    if (kind === "-") { old++; return code({ kind, number: old - 1, at: Math.max(1, next), text: line.slice(1) || " " }); }
    if (kind === "+") return code({ kind, number: next, at: next++, text: line.slice(1) || " " });
    if (kind === " ") { old++; return code({ kind, number: next, at: next++, text: line.slice(1) || " " }); }
    return { kind: "", text: line };
  });
}

// `git status --porcelain=v1 -z` entries: X is the index against HEAD, Y the worktree against the index.
// staged: the index differs from HEAD; unstaged: the worktree differs from the index (untracked
// counts). A file can be both. A conflict is unstaged until `git add` marks it resolved.
function parseStatus(entries) {
  return entries.map((entry) => {
    const [x, y] = entry, path = entry.slice(3), fresh = x === "?";
    const conflict = x === "U" || y === "U" || entry.startsWith("AA") || entry.startsWith("DD");
    const status = conflict ? "U" : x === "D" || y === "D" ? "D" : fresh || x === "A" || y === "A" ? "A" : "M";
    return { path, status, fresh, staged: !fresh && !conflict && x !== " ", unstaged: fresh || conflict || y !== " " };
  });
}

// `git worktree list --porcelain`: blank-line-separated records of "worktree <path>", "branch refs/heads/<name>", "detached", "bare".
// A bare record or one marked "prunable" (its folder is gone) is skipped.
function parseWorktrees(text) {
  return text.split("\n\n").map((record) => {
    const lines = record.split("\n"), path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "");
    return path && !lines.includes("bare") && !lines.some((l) => l.startsWith("prunable")) ? { path, label: branch ?? "detached" } : null;
  }).filter(Boolean);
}

export default class Changes extends View {
  init(_props, cx) {
    this.files = []; this.rows = []; this.diffWidth = 0; this.message = ""; this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
    // `my-changes.<command>` from keys.json or the confirm dialog; Herdr delivers them to shown copies only.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        try {
          // The shared entry, not this.root: the root lags until the refresh after a pick lands.
          const worktrees = this.worktrees ?? [], current = checkout()?.path ?? homeOf(worktrees, place().cwd)?.path;
          if (c === "next") { const w = nextDirty(ranked(worktrees, this.ranks), this.ranks, current); if (w) this.pickWorktree(w.path, cx); }
          else if (c === "main") { if (this.worktrees?.length) this.pickWorktree(this.worktrees[0].path, cx); }
          else if (c === "discard") this.discard(cx);
        } catch (e) { console.log(`my-changes: ${c} failed: ${e}`); }
        cx.notify();
      }
    });
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    cx.spawn(async (cx) => {
      try {
        while (this.watched === root) {
          await watchFolder(root);
          if (this.watched === root) this.refresh(cx);
        }
      } catch { this.watched = null; }
    });
  }

  refresh(cx) {
    // A refresh asked for mid-load runs after it, so a load that began before a stage or discard is not the last word.
    if (this.loading) { this.stale = true; return; }
    if (this.busy) return;
    const { cwd, on } = location(), context = key();
    if (context !== this.context) {
      this.context = context; this.root = null; this.files = []; this.open = null;
      this.setLines([]); this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.watched = null; this.closed = false; this.limited = false;
    }
    if (!cwd) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch((e) => ({ code: -1, stderr: String(e) }));
        if (key() !== context) return;
        if (top.code !== 0) {
          this.root = null; this.files = []; this.worktrees = []; this.ranks = null; this.setLines([]); this.open = null;
          this.error = top.code === -1 ? top.stderr : "Not a git repository";
          // A pinned folder that cannot be read is dropped, so the panel falls back to the focused pane's folder.
          if (checkout()) { setCheckout(null); this.stale = true; }
          return;
        }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        const status = await git(STATUS);
        if (status.code !== 0) throw new Error(status.stderr);
        const head = await git(["rev-parse", "--verify", "HEAD"]);
        const stats = {};
        const results = head.code === 0 ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t");
            if (!parts.length) continue;
            const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
          }
        }
        const entries = status.stdout.split("\0").filter(Boolean);
        const files = parseStatus(entries.slice(0, 1000)).map((f) => ({ ...f, ...(stats[f.path] ?? { add: 0, del: 0 }) }));
        const list = await git(["worktree", "list", "--porcelain"]);
        if (key() !== context) return;
        this.worktrees = list.code === 0 ? parseWorktrees(list.stdout) : [];
        this.root = root; this.on = on; this.hasHead = head.code === 0; this.files = files; this.limited = entries.length > 1000; this.error = null;
        this.watch(root, cx);
        if (this.open && !files.some((f) => f.path === this.open)) { this.open = null; this.setLines([]); }
        // The first file's diff shows until you pick another.
        if (!this.open && !this.closed && files.length) this.open = files[0].path;
        if (this.open) {
          try { await this.load(this.open, context); }
          catch { if (key() === context) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
        }
        this.scan(cx);
      } catch (e) { if (key() === context) this.error = String(e); }
      finally {
        this.loading = false;
        if (this.stale) { this.stale = false; this.refresh(cx); }
        cx.notify();
      }
    });
  }

  // Counts and ranks every worktree's changes, all at once and apart from the refresh of the
  // one shown. While the focused pane's worktree is clean, the hottest dirty one is shown.
  scan(cx) {
    const now = Date.now(), base = place(), from = JSON.stringify(base), worktrees = this.worktrees ?? [];
    if (this.scanning || now - (this.scanned ?? 0) < 2000 || worktrees.length < 2) return;
    this.scanning = true; this.scanned = now;
    cx.spawn(async (cx) => {
      try {
        // The pane's folder as git sees it: a cwd reached through a symlink matches no worktree path.
        const top = base.cwd ? await exec("git", [...READ, "rev-parse", "--show-toplevel"], { cwd: base.cwd, on: base.on }).catch(() => null) : null;
        const home = top?.code === 0 && top.stdout.trim() || base.cwd;
        const ranks = await Promise.all(worktrees.map(async ({ path }) => {
          try {
            const git = (args) => exec("git", [...READ, ...args], { cwd: path, on: base.on });
            const status = await git(STATUS);
            if (status.code !== 0) return { path, count: 0, heat: 0 };
            const count = status.stdout.split("\0").filter(Boolean).length;
            // Status alone reads the same after a second edit to a file; line counts tell them apart.
            const lines = count ? await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"]) : null;
            const sig = status.stdout + (lines?.stdout ?? ""), id = `${base.on ?? ""}:${path}`, entry = seen.get(id);
            if (!entry) seen.set(id, { sig, score: 0, at: now });
            else if (entry.sig !== sig) seen.set(id, { sig, score: heat(entry, now) + 1, at: now });
            return { path, count, heat: heat(seen.get(id), now) };
          } catch { return { path, count: 0, heat: 0 }; }
        }));
        if (JSON.stringify(place()) !== from) return;
        this.ranks = new Map(ranks.map((r) => [r.path, r])); this.home = { from, cwd: home };
        // A switch clears the commit message, so the worktree shown holds while one is being written.
        const value = autoCheckout(checkout(from), from, home, worktrees, ranks, Boolean(this.typing || this.message.trim() || this.busy));
        if (value !== undefined) setCheckout(value);
      } finally { this.scanning = false; cx.notify(); }
    });
  }

  async load(path, context) {
    const file = this.files.find((f) => f.path === path), root = this.root, on = this.on;
    if (!file) return;
    let lines;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    }
    if (key() === context && this.open === path) this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line), path);
  }

  setLines(lines, path) {
    this.rows = diffRows(lines, LANGS[EXT[path?.split(".").pop().toLowerCase()]]);
    this.diffWidth = Math.max(300, ...lines.map(line => line.length * 7 + 50));
  }

  pick(path, cx) {
    this.open = this.open === path ? null : path; this.setLines([]); this.note = null;
    this.closed = !this.open;
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(path, context); }
      catch (e) { if (key() === context && this.open === path) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  pickWorktree(path, cx) {
    setCheckout(path ? { from: JSON.stringify(place()), path, pinned: true } : null);
    this.picking = false;
    this.refresh(cx);
    cx.notify();
  }

  // Neovim at `line`: in a split to the right, or in a new tab.
  openAt(line, tab) {
    const file = this.files.find((f) => f.path === this.open);
    if (!file || !this.root || file.status === "D") return;
    run("terminal.open", { argv: ["nvim", `+${line}`, file.path], folder: this.root, place: tab ? "tab" : "right" });
  }

  // With anything staged, commits only that; otherwise stages everything first.
  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.context !== key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    const steps = this.files.some((f) => f.staged) ? [["commit", "-m", message]] : [["add", "-A"], ["commit", "-m", message]];
    this.busy = "commit"; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of steps) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (key() === context) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (key() === context) this.note = `Commit failed: ${e}`; }
      finally { this.busy = null; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  // Stages, unstages or discards one file, then refreshes. Pathspec magic is off, so a file
  // named `*.js` matches only itself.
  act(kind, file, cx) {
    if (!this.root || this.busy || this.context !== key()) return;
    const root = this.root, on = this.on, hasHead = this.hasHead, context = this.context, path = file.path;
    const git = async (args) => {
      const r = await exec("git", ["--literal-pathspecs", ...args], { cwd: root, on });
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
      return r;
    };
    this.busy = kind; this.note = null;
    cx.spawn(async (cx) => {
      try {
        if (kind === "stage") await git(["add", "--", path]);
        // `restore --staged` fails without a HEAD; dropping the index entry unstages there.
        else if (kind === "unstage") await git(hasHead ? ["restore", "--staged", "--", path] : ["rm", "--cached", "-f", "--", path]);
        else if (file.fresh) await git(["clean", "-f", "-q", "--", path]);
        // Back to HEAD, index and worktree; a path HEAD lacks (added, or added by a merge) leaves both.
        else if (hasHead && (await git(["ls-tree", "--name-only", "HEAD", "--", path])).stdout.trim()) await git(["restore", "--source=HEAD", "--staged", "--worktree", "--", path]);
        else await git(["rm", "-f", "--quiet", "--", path]);
      } catch (e) { if (key() === context) this.note = `Could not ${kind} ${path}: ${e}`; }
      finally { this.busy = null; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  // Discard asks first. The confirm dialog sends `my-changes.discard` back to every shown copy;
  // only the one that asked acts, and only while it still shows the same checkout.
  askDiscard(file) {
    asker = this; this.pendingDiscard = { path: file.path, context: this.context };
    const what = file.fresh ? "Deletes this untracked file." : file.status === "A" ? "Deletes this new file and drops it from the index."
      : "Restores the last commit's version; staged and unstaged changes are lost.";
    openOverlay({ mod: "confirm", kind: "dialog", modal: true, width: 420, height: 170,
      props: { title: `Discard ${file.path.split("/").pop()}?`, detail: `${file.path}: ${what} This cannot be undone.`, command: { name: "my-changes.discard" } } });
  }

  discard(cx) {
    if (asker !== this) return;
    const p = this.pendingDiscard, file = p && this.files.find((f) => f.path === p.path);
    asker = null; this.pendingDiscard = null;
    if (file && p.context === this.context && key() === p.context && !this.busy) this.act("discard", file, cx);
    else { this.note = "Discard did not run: the view changed or is busy."; cx.notify(); }
  }

  // Rows of a virtual list take no handlers of their own (the renderer throws), and
  // `on_item_click` reports neither a click count nor modifiers: two clicks on one row
  // within 400ms count as a double-click.
  rowClick(i) {
    const now = Date.now(), last = this.lastClick;
    this.lastClick = { i, t: now };
    if (last?.i !== i || now - last.t > 400) return;
    this.lastClick = null;
    const at = this.rows[i]?.at;
    if (at !== undefined) this.openAt(at, false);
  }

  diffRow({ kind, number, text, spans }, t) {
    const color = { c: t.dim, s: t.ansi2, n: t.ansi1, k: t.ansi5, o: t.ansi6, f: t.ansi4, t: t.ansi3 };
    if (kind === "@") return div().w_full().px(12).h(20).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(20).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(30).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(spans
        ? h_flex().flex_1().min_w(0).overflow_hidden().children(spans.map(([piece, kind]) => div().flex_none().when(Boolean(kind), (e) => e.text_color(color[kind])).child(piece)))
        : div().flex_1().min_w(0).truncate().child(text));
  }

  render(cx) {
    if (key() !== this.context) this.refresh(cx);
    const t = theme(), add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);
    const rank = (w) => this.ranks?.get(w.path) ?? { count: 0, heat: 0 };
    const ordered = ranked(this.worktrees ?? [], this.ranks), base = place(), entry = checkout(JSON.stringify(base));
    const away = Boolean(entry) && entry.path !== homeOf(this.worktrees ?? [], this.home?.from === JSON.stringify(base) ? this.home.cwd : base.cwd)?.path;
    return v_flex().id("changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Changes"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.files.length} files`))
        .when((this.worktrees?.length ?? 0) > 1, (e) => e.child(h_flex().id("worktree-chip").min_w(0).px(6).py(1).gap(4).items_center().rounded(4).cursor_pointer()
          .bg(this.picking ? t.selected : t.chrome).text_size(11).text_color(away ? t.accent : t.muted).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.picking = !this.picking; cx.notify(); })
          .child(div().truncate().child(this.worktrees.find((w) => w.path === this.root)?.label ?? "worktree")).child("▾")))
        .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
      // Same scroll shape as the file list below: a sized box, the list absolute inside it.
      .when(Boolean(this.picking), (e) => e.child(div().flex_none().h(Math.min(220, (ordered.length + 1) * 26 + 12)).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("worktree-list").absolute().inset_0().overflow_y_scroll().p(6)
        .child(h_flex().id("worktree-follow").h(26).flex_none().px(8).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(t.hover)).when(!entry?.pinned, (r) => r.bg(t.selected))
          .text_color(t.muted).on_click((_e, cx) => this.pickWorktree(null, cx)).child("Follow focused pane"))
        .children(ordered.map((w) => h_flex().id(`worktree-${w.path}`).h(26).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
          .when(w.path === this.root, (r) => r.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pickWorktree(w.path, cx))
          .child(div().flex_none().when(!rank(w).count, (e) => e.text_color(t.dim)).child(w.label)).child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(w.path))
          .when(rank(w).count > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.blocked).child(String(rank(w).count)))))))
        .child(Scrollbar.vertical("worktree-list").absolute().inset_0())))
      // overflow_y_scrollbar() wraps the list, so its sizing never reaches the panel's layout.
      .child(div().flex_1().min_h(44).max_h(this.files.length * 28 + 12).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6).children(this.files.map((f) => {
        const parts = f.path.split("/"), name = parts.pop(), hovered = this.hovered === f.path;
        // Row buttons stop the press and the click, so the row's own click (open the diff) stays out of it.
        const button = (id, icon, tip, action) => div().id(`${id}-${f.path}`).size(22).flex_none().flex().items_center().justify_center().rounded(5).text_color(t.muted)
          .hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip(tip).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); action(cx); }).child(icon);
        return h_flex().id(`change-${f.path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer().when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(f.path, cx))
          .on_hover((on, cx) => { if (on) this.hovered = f.path; else if (this.hovered === f.path) this.hovered = null; cx.notify(); })
          // Filled: all staged; faint: staged with more unstaged changes; hollow: nothing staged.
          .child(div().id(`staged-${f.path}`).size(8).flex_none().rounded(4).border_1().border_color(f.staged ? t.ansi2 : t.dim).when(f.staged, (e) => e.bg(f.unstaged ? t.ansi2 + "55" : t.ansi2))
            .tooltip(f.staged ? f.unstaged ? "Staged, with unstaged changes" : "Staged" : "Not staged"))
          .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
          .child(h_flex().flex_1().min_w(0).child(div().min_w(0).flex_shrink(100).text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name)))
          .when(hovered, (e) => e.child(h_flex().flex_none().gap(2)
            .when(f.unstaged, (e) => e.child(button("stage", "+", "Stage", (cx) => this.act("stage", f, cx))))
            .when(f.staged, (e) => e.child(button("unstage", "−", "Unstage", (cx) => this.act("unstage", f, cx))))
            .child(button("discard", "↺", "Discard…", () => this.askDiscard(f)))))
          .when(!hovered && f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(!hovered && f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
      })).when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder")))))
        .child(Scrollbar.vertical("changes-list").absolute().inset_0()))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(11)
        .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(this.diffWidth).h_full().child(v_virtual_list("changes-diff", this.rows.length, 20, (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t))).on_item_click((key) => this.rowClick(Number(key))).size_full())))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_color(t.dim).child("Select a file to view its changes"))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy === "commit" ? "Committing…" : this.files.some((f) => f.staged) ? "Commit staged" : "Commit all")));
  }
}
