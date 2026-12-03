
const registerRoomHandlers = require("./room.socket");
const registerCodeEditorHandler=require('./codeEditor.socket')
const {
    removeSocketFromRoom,
} = require("./presence.socket");
const registerChatHandlers = require("./chat.socket");
        const registerVideoCallHandlers = require("./videocall.soket");


const registerSocketHandlers = (io) => {
    io.on("connection", (socket) => {
        console.log("User connected:", socket.id);

        registerRoomHandlers(io, socket);
        registerChatHandlers(io, socket);
        registerCodeEditorHandler(io,socket)
        registerVideoCallHandlers(io,socket)


        // Detect when a socket is disconnecting
        socket.on("disconnecting", () => {
            for (const roomName of socket.rooms) {

                // Ignore the socket's private room
                if (!roomName.startsWith("room-")) continue;

                const roomId = Number(roomName.slice(5));

                const wentOffline = removeSocketFromRoom(
                    roomId,
                    socket.user.id,
                    socket.id
                );

                // Notify others only when the user has no
                // remaining connections in this room
                if (wentOffline) {
                    socket.to(roomName).emit("presence-update", {
                        userId: socket.user.id,
                        isOnline: false,
                    });
                }
            }
        });

        socket.on("disconnect", () => {
            console.log("User disconnected:", socket.id);
        });
    });
};

module.exports = registerSocketHandlers;
