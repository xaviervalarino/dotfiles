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

vim.keymap.set("n", "<leader>gd", "<cmd>DiffBandit git<cr>", { desc = "[g]it [d]iff" })
vim.keymap.set("n", "<leader>gc", "<cmd>DiffBandit commit<cr>", { desc = "[g]it [c]ommit panel" })
