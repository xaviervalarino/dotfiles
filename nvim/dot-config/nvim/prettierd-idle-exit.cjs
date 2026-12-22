// Exits a prettierd daemon after 10 minutes without a format request.
// prettierd has no idle timeout, so its daemons outlive Neovim.
// Load with NODE_OPTIONS=--require. The path check skips every other Node process.
// The daemon's own exit handler removes its port file.
if (/[\\/]core_d[\\/]lib[\\/]daemon\.js$/.test(process.argv[1] ?? "")) {
  const net = require("node:net");
  const idleMs = 10 * 60 * 1000; // 10 minutes
  const createServer = net.createServer;

  net.createServer = (...args) => {
    const server = createServer(...args);
    // Without unref(), the timer keeps the process alive after `prettierd stop`.
    const timer = setTimeout(() => process.exit(0), idleMs).unref();

    server.on("connection", () => timer.refresh());

    return server;
  };
}
