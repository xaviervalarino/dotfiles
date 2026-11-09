// A lazy file browser for the focused pane's folder (or the worktree picked here or in Changes),
// with bounded read-only previews, a fuzzy search over the repository's files and Neovim on double-click.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, shared, setShared, run, nextCommand } from "herdr";

// The folder the focused pane is in.
function place() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
// shared("my-checkout"), written by this panel and Changes: null or { from, path, pinned }. `from` is
// JSON.stringify(place()) of my-changes' identical place(); an entry applies only while it still matches,
// so a stale one reads as null and stays as written.
function checkout(from = JSON.stringify(place())) {
  const entry = shared("my-checkout");
  return entry?.from === from && typeof entry.path === "string" ? entry : null;
}
// setShared re-renders every mod and is persisted, so it runs only on a real change.
function setCheckout(value) { if (JSON.stringify(shared("my-checkout") ?? null) !== JSON.stringify(value)) setShared("my-checkout", value); }
// The worktree holding `cwd`: the deepest one, since a worktree can sit inside another.
function homeOf(worktrees, cwd) {
  return worktrees.filter((w) => cwd === w.path || cwd?.startsWith(w.path + "/")).sort((a, b) => b.path.length - a.path.length)[0];
}
function location() {
  const base = place();
  return { cwd: checkout()?.path ?? base.cwd, on: base.on, space: spaces().find(s => s.active)?.id };
}
const key = () => JSON.stringify(location());
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000, RESULTS = 200;
// A click previews after DOUBLE ms unless a second click on the same file opens Neovim first:
// the preview replaces the list, so an immediate swap puts the second click on the preview.
const DOUBLE = 300;

// `git worktree list --porcelain`: blank-line-separated records of "worktree <path>", "branch refs/heads/<name>", "detached", "bare",
// "prunable <reason>" (its folder is gone).
function parseWorktrees(text) {
  return text.split("\n\n").map((record) => {
    const lines = record.split("\n"), path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "");
    return path && !lines.includes("bare") && !lines.some((l) => l.startsWith("prunable")) ? { path, label: branch ?? "detached" } : null;
  }).filter(Boolean);
}

// fzf ranks the shown folder's files; the query reaches the script only as $1, never as script text. tr swaps NUL
// and newline so head can cut whole records; a newline inside a path comes back as NUL. RESULTS + 1 lines tell a cut list.
const SEARCH = `command -v fzf >/dev/null || { echo "fzf is not installed" >&2; exit 127; }
git ls-files --cached --others --exclude-standard -z | fzf --read0 --print0 --filter "$1" | tr '\\0\\n' '\\n\\0' | head -n ${RESULTS + 1}`;
// Paths from SEARCH's output, best first, each once.
function parseSearch(stdout) {
  return [...new Set(stdout.split("\n").filter(Boolean).map((p) => p.replace(/\0/g, "\n")))].map((path) => ({ path, base: path.lastIndexOf("/") + 1 }));
}

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows") return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.worktrees = []; this.query = ""; this.q = ""; this.results = []; this.at = 0; this.seq = 0; this.done = 0;
    this.handle = cx.focus_handle(); this.scroll = VirtualListScrollHandle.new();
    this.input = InputState.new({ placeholder: "Search files" });
    this.input.on("change", (_e, cx) => this.search(this.input.value(), cx));
    // Enter previews the selected result, Cmd-Enter (`secondary`) opens it in Neovim.
    this.input.on("submit", (e, cx) => {
      const file = this.results[this.at];
      if (!file) return;
      if (e.secondary) this.openNvim(file.path);
      else { this.show(file.path, cx); this.handle.focus(); }
      cx.notify();
    });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    // `my-files.search` focuses the search field; Herdr delivers it only while the panel shows this copy.
    cx.spawn(async cx => {
      for (;;) {
        if (await nextCommand() === "search" && this.git) { if (this.file) this.show(null); this.input.focus(); }
        cx.notify();
      }
    });
    this.refresh(cx);
    cx.timer.every(10000, cx => this.refresh(cx));
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    const context = this.context;
    cx.spawn(async cx => {
      try { while (this.context === context) { await watchFolder(root); if (this.current(context)) this.refresh(cx); } }
      catch { if (this.context === context) this.watched = null; }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? `${root}/${path}` : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    if (next !== this.context?.key) {
      if (this.context) this.saved.set(this.context.key, { folders: this.folders, file: this.file });
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.watched = null; this.error = null; this.limited = false;
      // A click from the previous folder would preview or open the same relative path here.
      this.loading = false; this.lastClick = null; this.results = []; this.searchError = null; this.done = ++this.seq;
      if (saved?.file) this.show(saved.file, cx);
    }
    if (!cwd || this.loading) return;
    const context = this.context;
    this.loading = true;
    this.limited = false;
    let failed = false;
    cx.spawn(async cx => {
      try {
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        const marks = {};
        if (top?.code === 0) {
          // Writes nothing under .git (index lock, fsmonitor cookie): the folder watch would refresh again.
          const status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd, on }).catch(() => null);
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[`${top.stdout.trim()}/${entry.slice(3)}`] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        }
        failed = top?.code !== 0;
        const list = top?.code === 0 ? await exec("git", ["worktree", "list", "--porcelain"], { cwd, on }).catch(() => null) : null;
        if (!this.current(context)) return;
        this.marks = marks; this.error = null; this.watch(cwd, cx);
        this.git = top?.code === 0; this.worktrees = list?.code === 0 ? parseWorktrees(list.stdout) : [];
        if (this.q) this.search(this.query, cx);
      } catch (e) { failed = true; if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        // A picked worktree that is gone or broken: drop the pick so the panel falls back to the focused pane's folder.
        if (failed && this.current(context) && checkout()?.path === cwd) { setCheckout(null); this.refresh(cx); }
        cx.notify();
      }
    });
  }

  // One fzf run per query; a result for an older query or another folder is dropped.
  search(value, cx) {
    const q = value.trim(), seq = ++this.seq, context = this.context;
    if (value !== this.query) this.at = 0;
    this.query = value; this.q = q;
    if (!q || !this.git) { this.results = []; this.searchError = null; this.done = seq; cx.notify(); return; }
    cx.spawn(async cx => {
      let results = [], error = null;
      try {
        const r = await exec("sh", ["-c", SEARCH, "sh", q], { cwd: context.cwd, on: context.on });
        // Exit 0 with nothing out and a complaint: git failed and fzf saw no files.
        if (r.code !== 0 || (!r.stdout && r.stderr.trim())) error = r.code === 127 ? "fzf is not installed" : `File search failed: ${r.stderr.trim().split("\n")[0] || `exit ${r.code}`}`;
        else results = parseSearch(r.stdout);
      } catch (e) { error = `File search failed: ${e}`; }
      if (seq !== this.seq || !this.current(context)) return;
      this.capped = results.length > RESULTS; this.results = results.slice(0, RESULTS); this.searchError = error; this.done = seq;
      this.at = Math.min(this.at, Math.max(0, this.results.length - 1));
      cx.notify();
    });
    cx.notify();
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  show(path, cx) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(`${root}/${path}`, { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
          font_family: settings().font_family, font_size: 12,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  // Neovim on a file of the shown folder, in a split right of the focused pane.
  openNvim(path) {
    if (path && this.root) run("terminal.open", { argv: ["nvim", "--", path], folder: this.root, place: "right" });
  }

  // Rows of a virtual list report neither a click count nor modifiers, so tree rows and results
  // both count two clicks on one file within DOUBLE ms as a double-click.
  clickFile(path, cx) {
    const now = Date.now(), last = this.lastClick;
    this.lastClick = { path, t: now };
    if (last?.path === path && now - last.t < DOUBLE) { this.lastClick = null; this.openNvim(path); }
    else cx.timer.after(DOUBLE, cx => { if (this.lastClick?.t === now) { this.lastClick = null; this.show(path, cx); cx.notify(); } });
    cx.notify();
  }

  pickWorktree(path, cx) {
    setCheckout(path ? { from: JSON.stringify(place()), path, pinned: true } : null);
    this.picking = false;
    cx.notify();
  }

  // Escape leaves a preview, else leaves the field with the query and results kept; Up and Down move through results.
  keyDown(e, cx) {
    const n = this.results.length;
    if (e.key === "escape" && this.file) { this.show(null); if (this.q) this.input.focus(); }
    else if (e.key === "escape" && this.typing) this.handle.focus();
    else if ((e.key === "up" || e.key === "down") && this.q && !this.file && n) {
      this.at = (this.at + (e.key === "down" ? 1 : n - 1)) % n;
      this.scroll.scroll_to_item(this.at);
    } else return;
    cx.stop_propagation(); cx.notify();
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[`${this.root}/${path}`];
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .when(this.lastClick?.path === path, el => el.bg(t.selected))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.clickFile(path, cx))
        .child(entry.dir ? svg(`mods/my-files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/my-files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  // Built inside the virtual list's layout pass: styles only, no handlers.
  result(file, selected, t) {
    const dir = file.path.slice(0, Math.max(0, file.base - 1));
    return div().w_full().h(28).flex_none().px(6).child(h_flex().size_full().px(8).gap(7).items_center().rounded(7).when(selected || this.lastClick?.path === file.path, el => el.bg(t.selected))
      .child(svg("mods/my-files/file.svg").size(14).flex_none().text_color(t.muted))
      .child(div().flex_none().max_w(220).truncate().child(file.path.slice(file.base)))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(dir)));
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    const t = theme(), base = place(), entry = checkout(JSON.stringify(base)), worktrees = this.worktrees ?? [], searching = Boolean(this.git && this.q && !this.file);
    const here = homeOf(worktrees, this.root), away = Boolean(entry) && entry.path !== homeOf(worktrees, base.cwd)?.path, waiting = this.done !== this.seq;
    return v_flex().id("files").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).on_key_down((e, cx) => this.keyDown(e, cx))
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.show(null); cx.notify(); }).child("←")))
        .child(div().font_semibold().child("Files"))
        .when(worktrees.length > 1, el => el.child(h_flex().id("worktree-chip").min_w(0).px(6).py(1).gap(4).items_center().rounded(4).cursor_pointer()
          .bg(this.picking ? t.selected : t.chrome).text_size(11).text_color(away ? t.accent : t.muted).hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { this.picking = !this.picking; cx.notify(); })
          .child(div().truncate().child(here?.label ?? "worktree")).child("▾")))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(this.file ?? this.root?.split(/[\\/]/).pop() ?? ""))
        .when(Boolean(this.file), el => el.child(div().id("files-nvim").flex_none().p(4).rounded(5).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.openNvim(this.file)).child(svg("icons/nvim.svg").size(14)))))
      // Same scroll shape as Changes' worktree list: a sized box, the list absolute inside it.
      .when(Boolean(this.picking) && worktrees.length > 1, el => el.child(div().flex_none().h(Math.min(220, (worktrees.length + 1) * 26 + 12)).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("worktree-list").absolute().inset_0().overflow_y_scroll().p(6)
          .child(h_flex().id("worktree-follow").h(26).flex_none().px(8).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover)).when(!entry?.pinned, r => r.bg(t.selected))
            .text_color(t.muted).on_click((_e, cx) => this.pickWorktree(null, cx)).child("Follow focused pane"))
          .children(worktrees.map(w => h_flex().id(`worktree-${w.path}`).h(26).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
            .when(w === here, r => r.bg(t.selected)).hover(s => s.bg(t.hover)).on_click((_e, cx) => this.pickWorktree(w.path, cx))
            .child(div().flex_none().child(w.label)).child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(w.path)))))
        .child(Scrollbar.vertical("worktree-list").absolute().inset_0())))
      .when(Boolean(this.git) && !this.file, el => el.child(h_flex().flex_none().px(10).py(8).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().id("files-search").flex_1().min_w(0).h(30).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).flex_1().h_full().text_size(12).text_color(t.foreground))
          .when(Boolean(this.query), el => el.child(div().id("files-clear").flex_none().pl(6).cursor_pointer().text_color(t.dim).hover(s => s.text_color(t.foreground))
            .on_click((_e, cx) => { this.input.set_value(""); this.search("", cx); this.input.focus(); }).child("×"))))
        .when(Boolean(this.q) && !waiting && !this.searchError, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(this.capped ? `${RESULTS}+` : String(this.results.length))))))
      .when(searching, el => el.child(div().flex_1().min_h(0).relative().pt(6)
        .child(v_virtual_list("files-results", this.results.length, 28, i => this.results[i].path,
          range => this.results.slice(range.start, range.end).map((file, j) => this.result(file, range.start + j === this.at, t)))
          .track_scroll(this.scroll).on_item_click((path, cx) => { this.at = Math.max(0, this.results.findIndex(f => f.path === path)); this.clickFile(path, cx); }).size_full())
        .child(Scrollbar.vertical("files-results").absolute().inset_0())
        .when(!this.results.length, el => el.child(div().absolute().top(6).px(14).py(6).text_size(12).text_color(t.dim).child(this.searchError ?? (waiting ? "Searching…" : "No matching files"))))))
      .when(!this.file && !searching, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.code ? Editor.new(this.code).flex_1().min_h(0) : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}
