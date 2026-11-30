const prisma = require("../config/prisma")


const registerCodeEditorHandler =  (io,socket)=>{
socket.on('code-change',async (data,callback)=>{
    try {
        const roomId=Number(data?.roomId)
        const code = data?.code

        if (!Number.isInteger(roomId) || roomId <= 0) {
            return callback?.({
                success: false,
                message: "Valid room ID is required",
            });
        }

        if (typeof code !== "string" || code.length > 100000) {
            return callback?.({
                success: false,
                message: "Invalid code content",
            });
        }
        const membership=await prisma.roomMember.findUnique({
            where:{
                roomId_userId:{
                    roomId,
                    userId:socket.user.id
                }
            }
        })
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

        // Broadcast code to everyone except the sender
        socket.to(roomName).emit("code-update", {
            code,
            userId: socket.user.id,
        });

        return callback?.({
            success: true,
        });



    } catch (error) {
                console.error("Code synchronization error:", error);

        return callback?.({
            success: false,
            message: "Failed to synchronize code",
        });

    }
})
}

module.exports=registerCodeEditorHandler