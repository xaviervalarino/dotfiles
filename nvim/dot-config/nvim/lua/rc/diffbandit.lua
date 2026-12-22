local diffbandit = require("diffbandit")

diffbandit.setup({
    actions = {
        keys = {
            -- The default <Space> disables <Leader> in every diff pane
            toggle_stage = "<Leader>ga",
        },
    },
})

-- TODO: remove when DiffBandit fixes "Invalid 'line': out of range" in render.lua
-- After an edit shortens a buffer, skip repaints until the re-diff updates the line map.
local render = require("diffbandit.session.render")
local draw = render.render

local function is_stale(session, side)
    return session["preserve_" .. side .. "_buffer_lines"]
        and vim.api.nvim_buf_line_count(session[side .. "_buf"]) < #session.view[side]
end

render.render = function(session)
    if not (is_stale(session, "left") or is_stale(session, "right")) then
        draw(session)
    end
end

-- DiffBandit commits when the message buffer is written, and 'autowriteall' writes
-- modified buffers on :qa and :!cmd. Turn it off while a view or panel is open.
vim.api.nvim_create_autocmd("OptionSet", {
    group = vim.api.nvim_create_augroup("DiffBanditAutowrite", { clear = true }),
    pattern = "modified",
    callback = function()
        vim.o.autowriteall = not diffbandit.is_running({ any = true, panel = true })
    end,
})

local actions = require("telescope.actions")
local action_state = require("telescope.actions.state")

--- Open the selected commit, or one diff from the oldest to the newest marked commit
local function open_commits(prompt_bufnr)
    local commits = action_state.get_current_picker(prompt_bufnr):get_multi_selection()
    if #commits == 0 then
        commits = { action_state.get_selected_entry() }
    end
    actions.close(prompt_bufnr)

    -- The picker lists the newest commit first
    table.sort(commits, function(a, b)
        return a.index < b.index
    end)
    local newest, oldest = commits[1], commits[#commits]
    if not newest then
        return
    end

    local _, err
    if newest == oldest then
        _, err = diffbandit.git_commit(newest.value)
    else
        _, err = diffbandit.git_compare(oldest.value .. "^", newest.value, { direct = true })
    end
    if err then
        vim.notify(err, vim.log.levels.ERROR)
    end
end

local function pick_commits()
    require("telescope.builtin").git_commits({
        prompt_title = "Commits (<Tab> marks a range)",
        attach_mappings = function(_, map)
            -- Telescope checks out the commit on <CR> and resets the branch on these keys
            actions.select_default:replace(open_commits)
            for _, key in ipairs({ "<C-r>m", "<C-r>s", "<C-r>h" }) do
                map({ "i", "n" }, key, actions.nop)
            end
            return true
        end,
    })
end

vim.keymap.set("n", "<leader>gd", "<cmd>DiffBandit git<cr>", { desc = "[g]it [d]iff" })
vim.keymap.set("n", "<leader>gc", "<cmd>DiffBandit commit<cr>", { desc = "[g]it [c]ommit panel" })
vim.keymap.set("n", "<leader>gl", pick_commits, { desc = "[g]it [l]og" })
