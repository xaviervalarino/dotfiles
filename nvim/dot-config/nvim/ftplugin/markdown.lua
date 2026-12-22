vim.opt_local.wrap = true
vim.opt_local.formatprg = "NODE_OPTIONS=--require="
    .. vim.fn.stdpath("config")
    .. "/prettierd-idle-exit.cjs prettierd % --prose-wrap=always --print-width=100"
