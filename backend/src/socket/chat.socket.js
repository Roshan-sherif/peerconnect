const { success } = require('zod')
const prisma = require('../config/prisma')

const registerChatHandlers = (io, socket) => {
    socket.on('send-message', async (data, callback) => {
        try {
            const roomId = Number(data?.roomId)
            const content = data?.content

            if (!Number.isInteger(roomId) || roomId <= 0) {
                return callback?.({
                    success: false,
                    message: "Valid room ID is required",
                });
            }

            // Validate message content
            if (typeof content !== "string" || !content.trim()) {
                return callback?.({
                    success: false,
                    message: "Message cannot be empty",
                });
            }
            const trimmedContent = content.trim();

            if (trimmedContent.length > 2000) {
                return callback?.({
                    success: false,
                    message: "Message cannot exceed 2000 characters",
                });
            }
            const membership = await prisma.roomMember.findUnique({
                where: {
                    roomId_userId: {
                        roomId,
                        userId: socket.user.id
                    }
                }

            })
            if (!membership) {
                return callback?.({
                    success: false,
                    message: 'You are not a member of htis room'

                })

            }
            const roomName = `room-${roomId}`;

            const message = await prisma.message.create({
                data: {
                    content: trimmedContent,
                    senderId: socket.user.id,
                    roomId,
                },select: {
                        id: true,
                        content: true,
                        roomId: true,
                        createdAt: true,
                        sender: {
                            select: {
                                id: true,
                                name: true,
                            },
                        }

                    
                }
            })
            io.to(roomName).emit('receive-message', message)
            console.log('helasdfsdaflo')
            return callback?.({
                success: true,
                message: 'message sent successfully',
                messageId: message.id
            })
        } catch (err) {
            console.error("Send message error:", err);

            return callback?.({
                success: false,
                message: "Failed to send message",
            });


        }
    })
}

module.exports = registerChatHandlers;