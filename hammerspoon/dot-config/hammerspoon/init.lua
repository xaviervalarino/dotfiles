hs.console.clearConsole()

-- Install SpoonInstall if it's not already instaled
if not pcall(hs.fs.dir, "./Spoons") then
    hs.fs.mkdir("./Spoons/")
end

if not hs.spoons.isInstalled("SpoonInstall") then
    local url = "https://raw.githubusercontent.com/Hammerspoon/Spoons/master/Source/SpoonInstall.spoon/"
    local path = "./Spoons/SpoonInstall.spoon/"
    local function download_file(filename)
        os.execute(string.format("curl %s%s > %s%s", url, filename, path, filename))
    end
    hs.fs.mkdir(path)
    download_file("init.lua")
    download_file("docs.json")
end

hs.loadSpoon("SpoonInstall")

-- Load Hammerspoon annotations for Sumneko LSP
spoon.SpoonInstall:andUse("EmmyLua")

-- allow Hammerspoon to be used through CLI
-- `hs` to start REPL
-- `hs -c "{lua cmd}"` to run commands

-- TODO: would be nice to look up $HOMEBREW_PREFIX location
require("hs.ipc")
hs.ipc.cliInstall("/opt/homebrew/")

local switcher = require("switcher")

local app_select = switcher.app_select
local goto_chrome_tab = switcher.goto_chrome_tab
local detach_chrome_tab = switcher.detach_chrome_tab

-- App launcher -----------------------------------------------------
Launch = {}
local work = nil -- hs.execute('uname -n'):find '<NAME>'

Launch.mail = work and goto_chrome_tab("mail.google.com") or app_select("Mail")
Launch.calendar = work and goto_chrome_tab("calendar.google.com") or app_select("Calendar")
Launch.meet = goto_chrome_tab("meet.google.com")
Launch.nts = goto_chrome_tab("nts.live")

-- Manage windows ---------------------------------------------------
WM = require("window-manager")
WM.detach_chrome_tab = detach_chrome_tab

-- Menu Item Selection ----------------------------------------------
Menu_item = function(app_name, menu_item)
    local app = hs.application.find(app_name)
    app:selectMenuItem(menu_item)
end

-- Handlers ---------------------------------------------------------

Thunderbolt = hs.usb.watcher.new(function(event)
    print("USB", event.eventType, event.productName)
    if event.productName == "USB 10/100/1000 LAN" then
        print("USB LAN " .. event.eventType)
        hs.wifi.setPower(event.eventType == "removed")

        -- pull all windows onto laptop monitor
        if event.eventType == "removed" then
            (function()
                local ws = hs.window.allWindows()
                for _, w in ipairs(ws) do
                    local screen = w:screen()
                    w:move(w:frame():toUnitRect(screen:frame()), hs.screen.mainScreen(), true, 0)
                end
            end)()
        end
    end
end)
Thunderbolt:start()

---------------------------------------------------------------------
-- Watch for changes to the default output device (e.g., when headphones are plugged in)
local lastDevice = hs.audiodevice.defaultOutputDevice():name()

hs.audiodevice.watcher.setCallback(function(event)
    local currentDevice = hs.audiodevice.defaultOutputDevice():name()

    if event == "dOut" and currentDevice ~= lastDevice then
        -- Optional: print device name to Hammerspoon console for debugging
        hs.printf("Audio output changed to: %s", currentDevice)

        -- Adjust this string check to match your device name if needed
        if
            string.find(string.lower(currentDevice), "external headphones")
            or string.find(string.lower(currentDevice), "audio jack")
            or string.find(string.lower(currentDevice), "usb audio")
        then
            -- TODO: this doesn't work for all devices
            hs.audiodevice.defaultOutputDevice():setVolume(2)
            hs.alert.show("Volume set to 2 for " .. currentDevice)
        end

        lastDevice = currentDevice
    end
end)

hs.audiodevice.watcher.start()
---------------------------------------------------------------------
-- Auto-reload Hammerspoon when config files change
Auto_reload_watcher = hs.pathwatcher
    .new(os.getenv("HOME") .. "/.hammerspoon/", function(files)
        for _, file in ipairs(files) do
            if file:sub(-4) == ".lua" then
                hs.reload()
                return
            end
        end
    end)
    :start()

require("util").alert("🔨 loaded")
