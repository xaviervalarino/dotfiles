# Personal Dotfiles

Dotfiles for MacOS.

I use [`stow`](https://www.gnu.org/software/stow/) to manage my dotfiles. If you're not familiar with it, it simplifies the process of symlinking the dotfiles in this repo to their intended config location.

## Bootstrap

```sh
source <(curl -s https://raw.githubusercontent.com/xaviervalarino/dotfiles/main/setup/bootstrap.mac.sh)
```

## Terminals

WezTerm and Ghostty are both set up. See [`docs/terminals.md`](./docs/terminals.md) for how the theme reaches each one and how to remove either.

## Git Fuzzy Completions

Context-aware fuzzy completion for Git triggered by `**<TAB>` (powered by `fzf` via [`zsh/dot-fzf-git.zsh`](./zsh/dot-fzf-git.zsh)):

- `git diff -- **` / `git diff **`: changed & deleted files with diff preview (`-m` multi-select)
- `git diff --cached **`: staged files with diff preview
- `git diff <branch> **`: files changed against that branch/commit
- `git add **`: unstaged files (modified, deleted, untracked) with diff/preview
- `git restore **`: unstaged files (or staged files when `--staged` is passed)
- `git reset **` / `git unstage **`: staged files to unstage (or branches/commits with `--hard`)
- `git checkout **` / `git co **` / `git switch **`: branches sorted by commit date
- `git branch -d **`: local branches for deletion (`-m` multi-select)
- `g` alias: works identically for all Git commands (`g diff -- **`, `g co **`, etc.)

## Post Install

### Symbol font

Secondary symbol font used in WezTerm / Neovim is installed via Homebrew (`font-symbols-only-nerd-font`). Can also be downloaded manually:

[Download - Symbols Nerd Font](https://github.com/ryanoasis/nerd-fonts/raw/master/src/glyphs/Symbols-2048-em%20Nerd%20Font%20Complete.ttf)
### Zen Browser

To symlink `user.js` and `chrome/userChrome.css` into your active Zen profile:

```sh
./zen/bootstrap.sh
```

### Browser Extensions

Extensions for Firefox and Chrome

Install extensions:

- [Privacy Badger](https://privacybadger.org/)
- [uBlock Origin](https://ublockorigin.com/)
  - TODO: Add Google search blacklist
- [Vimium C](https://github.com/gdh1995/vimium-c)
  - **Custom Theme:** [`zen/extensions/vimium-c.css`](./zen/extensions/vimium-c.css) (GitHub Light/Dark theme with Apple SF Pro typography)
  - **Backup / Settings:** [`zen/extensions/vimium-c.json`](./zen/extensions/vimium-c.json) (purged Chinese engines, added developer shortcuts & React docs)
  - **Quick Apply CSS:** `pbcopy < zen/extensions/vimium-c.css` -> paste into **Custom CSS styles for Vimium C UI**

- [ClearURLs](https://clearurls.gitlab.io/)
- Add [Bypass Paywall](https://github.com/iamadamdev/bypass-paywalls-chrome)

  - [Firefox link](https://github.com/iamadamdev/bypass-paywalls-chrome/releases/latest/download/bypass-paywalls-firefox.xpi)
  - Chrome requires putting extensions into "Developer Mode", use the code snippet below to download and install

  ```
  git clone --depth 1 https://github.com/iamadamdev/bypass-paywalls-chrome ~/Downloads/bypass-paywalls-chrome;\
  open -a /Applications/Google\ Chrome.app chrome://extensions/;\
  open ~/Downloads
  ```

Settings:
- Turn off Saved passwords:
  - Firefox://about:preferences#privacy --- turn off **about:preferences#privacy** > "Ask to save logins and passwords for websites
  - Chrome://settings/passwords --- turn off "Offer to save passwords"
