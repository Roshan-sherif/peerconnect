
require("dotenv").config();

const http = require("http");
const { Server } = require("socket.io");

const app = require("./app");
const registerSocketHandlers = require("./socket");
const socketAuth = require("./middleware/auth.socket");

const PORT = process.env.PORT || 5000;

const allowedOrigins = process.env.CLIENT_ORIGINS.split(",");

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    credentials: true,
  },
});

io.use(socketAuth);
registerSocketHandlers(io);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});
