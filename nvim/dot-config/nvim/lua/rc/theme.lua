local M = {}

--------------------------------------------------------------------------------
-- Color Management System:
--   COLOR_MODE:    Polarity ("dark" | "light") - controls background luminance,
--                  statusline contrast, diffs, and prompt indicators.
--   COLOR_PALETTE: Theme family ("github" | "rose-pine") - controls the syntax
--                  palette and colorscheme plugin.
--------------------------------------------------------------------------------

local function get_theme_dir()
    local base = vim.env.XDG_STATE_HOME or (vim.env.HOME .. "/.local/state")
    return base .. "/theme"
end

local function read_state(name)
    local f = io.open(get_theme_dir() .. "/" .. name, "r")
    if not f then
        return nil
    end
    local content = f:read("*a")
    f:close()
    if content then
        content = content:gsub("%s+", "")
        if content ~= "" then
            return content
        end
    end
    return nil
end

local function write_state(name, content)
    local dir = get_theme_dir()
    vim.fn.mkdir(dir, "p")
    local f = io.open(dir .. "/" .. name, "w")
    if f then
        f:write(content)
        f:close()
    end
end

--- Pane key for per-pane overrides, set by zshrc (WezTerm pane ID or Ghostty tty)
local function get_pane_id()
    local pane_id = vim.env.THEME_PANE_ID or vim.env.WEZTERM_PANE
    if pane_id and pane_id ~= "" then
        return pane_id
    end
    return nil
end

--- Recolor Ghostty, which has no user vars, through the term-colors script;
--- with no mode override it follows macOS
local function sync_ghostty(mode, palette)
    if vim.env.TERM_PROGRAM ~= "ghostty" or vim.fn.executable("term-colors") == 0 then
        return
    end
    local pane_id = get_pane_id()
    local overridden = read_state("mode") or (pane_id and read_state("pane_" .. pane_id))
    local out = vim.fn.system({ "term-colors", overridden and mode or "auto", palette })
    if vim.v.shell_error == 0 then
        io.stdout:write(out)
    end
end

local is_rex = vim.env.TERM_PROGRAM == "rex"

--- Mode last applied by apply_theme. Neovim changes 'background' on its own when the
--- terminal reports a color scheme, so 'background' can differ from the loaded colorscheme.
M.current_mode = nil

--- macOS appearance: "dark" or "light"
local function system_mode()
    local handle = io.popen("defaults read -g AppleInterfaceStyle 2>/dev/null")
    local style = handle and handle:read("*a")
    if handle then
        handle:close()
    end
    if style and style:find("Dark") then
        return "dark"
    end
    return "light"
end

--- Rex color scheme setting, then macOS. Rex answers the color scheme query with dark
--- in a new pane, so theme-mode reads Rex's setting instead.
local function rex_mode()
    if vim.fn.executable("theme-mode") == 1 then
        local out = vim.trim(vim.fn.system({ "theme-mode" }))
        if out == "dark" or out == "light" then
            return out
        end
    end
    return system_mode()
end

--- Set Rex's color scheme ("dark", "light" or "auto") for every Rex pane
local function set_rex_scheme(scheme)
    vim.fn.system({ "rex", "do", "client.setting.interface.appearance.scheme", "value=" .. scheme })
end

--- Get the desired mode ("dark" or "light") based on COLOR_MODE or macOS appearance
function M.get_mode()
    if is_rex then
        return rex_mode()
    end

    local pane_id = get_pane_id()
    if pane_id then
        local saved = read_state("pane_" .. pane_id)
        if saved == "dark" or saved == "light" then
            return saved
        end
    end

    -- Only WezTerm injects COLOR_MODE at spawn. Elsewhere it is the parent shell's copy
    -- from its startup and goes stale when macOS switches appearance.
    local mode = vim.env.WEZTERM_PANE and vim.env.COLOR_MODE
    if mode == "dark" or mode == "light" then
        return mode
    end

    -- Check persistent state file
    local saved = read_state("mode")
    if saved == "dark" or saved == "light" then
        return saved
    end

    return system_mode()
end

--- Get the desired palette ("github", "rose-pine", etc.) based on COLOR_PALETTE
function M.get_palette()
    local palette = vim.env.COLOR_PALETTE
    if palette and palette ~= "" then
        return palette:lower():gsub("%s+", "")
    end

    return read_state("palette") or "github"
end

--- Apply theme based on mode ("dark" or "light") and palette ("github", "rose-pine")
function M.apply_theme(mode, palette)
    mode = mode or M.get_mode()
    palette = palette or M.get_palette()
    M.current_mode = mode
    vim.o.background = mode

    if palette == "rose-pine" then
        local has_rp, rp = pcall(require, "rose-pine")
        if has_rp then
            rp.setup({
                styles = {
                    transparency = true,
                },
            })
        end
        local scheme = mode == "dark" and "rose-pine" or "rose-pine-dawn"
        if not pcall(vim.cmd.colorscheme, scheme) then
            palette = "github"
        end
    end

    if palette == "github" then
        local has_github, github_theme = pcall(require, "github-theme")
        if has_github then
            github_theme.setup({
                options = {
                    transparent = true,
                },
                groups = {
                    all = {
                        StatusLine = { bg = "NONE", fg = "fg2" },
                        StatusLineNC = { bg = "NONE", fg = "fg3" },
                        NormalFloat = { bg = "bg0", fg = "fg1" },
                        FloatBorder = { bg = "bg0", fg = "palette.border.default" },
                        FloatTitle = { bg = "bg0", fg = "palette.accent.fg", bold = true },
                        CursorLine = { bg = "bg2" },
                        WinbarPath = { fg = "fg2" },
                        WinbarFile = { fg = "fg1", bold = true },
                        WinbarMod = { fg = "palette.attention.fg", bold = true },
                        TelescopeResultsDiffAdd = { fg = "palette.success.fg", bold = true },
                        TelescopeResultsDiffChange = { fg = "palette.attention.fg", bold = true },
                        TelescopeResultsDiffDelete = { fg = "palette.danger.fg", bold = true },
                        TelescopeResultsDiffUntracked = { fg = "fg3" },
                        diffAdded = { fg = "palette.success.fg" },
                        diffRemoved = { fg = "palette.danger.fg" },
                        diffChanged = { fg = "palette.attention.fg" },
                        diffLine = { fg = "palette.accent.fg" },
                    },
                },
            })
        end

        local scheme = mode == "dark" and "github_dark" or "github_light"
        local has_github_theme = pcall(vim.cmd.colorscheme, scheme)
        if not has_github_theme then
            pcall(vim.cmd.colorscheme, "default")
        end
    end
end

function M.setup()
    M.apply_theme()

    -- User command: :Theme [dark|light|auto] [github|rose-pine]
    vim.api.nvim_create_user_command("Theme", function(opts)
        local args = vim.split(vim.trim(opts.args), "%s+")
        local arg_mode = args[1] and args[1]:lower() or ""
        local arg_palette = args[2] and args[2]:lower() or nil

        -- Allow passing palette as first arg: :Theme rose-pine
        if arg_mode == "rose-pine" or arg_mode == "github" then
            arg_palette = arg_mode
            arg_mode = ""
        end

        local pane_id = get_pane_id()
        local is_wezterm = vim.env.WEZTERM_PANE and vim.env.WEZTERM_PANE ~= "" and not vim.env.TMUX

        if arg_palette and arg_palette ~= "" then
            vim.env.COLOR_PALETTE = arg_palette
            write_state("palette", arg_palette)
            if is_wezterm then
                io.stdout:write("\027]1337;SetUserVar=COLOR_PALETTE=" .. vim.base64.encode(arg_palette) .. "\007")
            end
        end

        if arg_mode == "dark" or arg_mode == "light" then
            vim.env.COLOR_MODE = arg_mode
            if is_rex then
                set_rex_scheme(arg_mode)
            else
                write_state("mode", arg_mode)
                if pane_id then
                    write_state("pane_" .. pane_id, arg_mode)
                end
            end
            M.apply_theme(arg_mode, arg_palette)
            if is_wezterm then
                io.stdout:write("\027]1337;SetUserVar=COLOR_MODE=" .. vim.base64.encode(arg_mode) .. "\007")
            end
            sync_ghostty(arg_mode, arg_palette or M.get_palette())
            print("Theme set to " .. (arg_palette or M.get_palette()) .. " (" .. arg_mode .. ")")
        elseif arg_mode == "auto" or arg_mode == "system" or arg_mode == "reset" then
            vim.env.COLOR_MODE = nil
            if is_rex then
                set_rex_scheme("auto")
            end
            local theme_dir = get_theme_dir()
            os.remove(theme_dir .. "/mode")
            if pane_id then
                os.remove(theme_dir .. "/pane_" .. pane_id)
            end
            -- Rex's setting can still read the old scheme right after set_rex_scheme
            local detected = is_rex and system_mode() or M.get_mode()
            M.apply_theme(detected, arg_palette)
            if is_wezterm then
                io.stdout:write("\027]1337;SetUserVar=COLOR_MODE=" .. vim.base64.encode("auto") .. "\007")
            end
            sync_ghostty(detected, arg_palette or M.get_palette())
            print("Theme reset to auto (macOS appearance: " .. detected .. ")")
        elseif arg_palette then
            M.apply_theme(nil, arg_palette)
            sync_ghostty(M.get_mode(), arg_palette)
            print("Palette set to " .. arg_palette .. " (" .. M.get_mode() .. ")")
        else
            print(
                "Current: "
                    .. M.get_palette()
                    .. " ("
                    .. (vim.env.COLOR_MODE or ("auto (" .. M.get_mode() .. ")"))
                    .. ")"
            )
            print("Usage: :Theme [dark|light|auto] [github|rose-pine]")
        end
    end, {
        nargs = "*",
        complete = function(_, line)
            local words = vim.split(line, "%s+")
            if #words <= 2 then
                return { "dark", "light", "auto", "github", "rose-pine" }
            else
                return { "github", "rose-pine" }
            end
        end,
        desc = "Set or reset Neovim theme mode (dark, light, auto) and palette (github, rose-pine)",
    })

    local function sync_mode()
        local desired = M.get_mode()
        -- Setting 'background' reloads the colorscheme, so check both
        if desired ~= M.current_mode or desired ~= vim.o.background then
            M.apply_theme(desired)
        end
    end

    -- When returning focus to Neovim, if mode is auto, sync with appearance
    local group = vim.api.nvim_create_augroup("ThemeSync", { clear = true })
    vim.api.nvim_create_autocmd("FocusGained", { group = group, callback = sync_mode })

    -- Rex reports each color scheme change, and Neovim then sets 'background'. Re-read
    -- the mode rather than trust that value: a new Rex pane reports dark in light mode.
    -- The delay gives Rex time to save its setting.
    if is_rex then
        vim.api.nvim_create_autocmd("OptionSet", {
            group = group,
            pattern = "background",
            callback = function()
                vim.defer_fn(sync_mode, 300)
            end,
        })
    end
end

return M
