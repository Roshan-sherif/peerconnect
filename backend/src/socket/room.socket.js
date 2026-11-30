
const prisma = require("../config/prisma");
const {
    addSocketToRoom,
    getOnlineUserIds,
    removeSocketFromRoom
} = require("./presence.socket");
const registerChatHandlers = require("./chat.socket");

const registerRoomHandlers = (io, socket) => {

    socket.on("join-room", async (data, callback) => {

        try {
            const inviteCode = data?.inviteCode;

            if (!inviteCode || typeof inviteCode !== "string") {
                return callback?.({
                    success: false,
                    message: "Valid invite code is required",
                });
            }

            // Find the room using its invite code.
            const room = await prisma.room.findUnique({
                where: {
                    inviteCode: inviteCode.trim().toUpperCase(),
                },
                select: {
                    id: true,
                },
            });

            if (!room) {
                return callback?.({
                    success: false,
                    message: "Room not found",
                });
            }

            // Verify that the authenticated user belongs to this room.
            const membership = await prisma.roomMember.findUnique({
                where: {
                    roomId_userId: {
                        roomId: room.id,
                        userId: socket.user.id,
                    },
                },
            });

            if (!membership) {
                return callback?.({
                    success: false,
                    message: "You are not a member of this room",
                });
            }

            // Join only after authorization succeeds.
            await socket.join(`room-${room.id}`);

            const roomName = `room-${room.id}`;


            const wasOffline = addSocketToRoom(
                room.id,
                socket.user.id,
                socket.id
            );
            if (wasOffline) {
                socket.to(roomName).emit("presence-update", {
                    userId: socket.user.id,
                    isOnline: true,
                });
            }

            socket.emit("room-presence", {
                roomId: room.id,
                onlineUserIds: getOnlineUserIds(room.id),
            });

            console.log(
                `User ${socket.user.id} joined room-${room.id}`
            );

            return callback?.({
                success: true,
                roomId: room.id,
            });
        } catch (error) {
            console.error("Join room error:", error);

            return callback?.({
                success: false,
                message: "Failed to join room",
            });
        }
    });

    socket.on("leave-room", async (data, callback) => {
    try {
        const roomId = Number(data?.roomId);

        if (!Number.isInteger(roomId) || roomId <= 0) {
            return callback?.({
                success: false,
                message: "Valid room ID is required",
            });
        }

        // Verify that the user belongs to this room
        const membership = await prisma.roomMember.findUnique({
            where: {
                roomId_userId: {
                    roomId,
                    userId: socket.user.id,
                },
            },
        });

        if (!membership) {
            return callback?.({
                success: false,
                message: "You are not a member of this room",
            });
        }

        const roomName = `room-${roomId}`;

        if (!socket.rooms.has(roomName)) {
    return callback?.({
        success: false,
        message: "You have not joined this room",
    });
}

        // Remove this socket from the presence map
        const wentOffline = removeSocketFromRoom(
            roomId,
            socket.user.id,
            socket.id
        );

        // Leave the Socket.IO room
        await socket.leave(roomName);

        // Notify others only if this was the user's final connection
        if (wentOffline) {
            socket.to(roomName).emit("presence-update", {
                userId: socket.user.id,
                isOnline: false,
            });
        }

        return callback?.({
            success: true,
            message: "Successfully left the room",
        });

    } catch (error) {
        console.error("Leave room error:", error);

        return callback?.({
            success: false,
            message: "Failed to leave room",
        });
    }
});
};

module.exports = registerRoomHandlers;
