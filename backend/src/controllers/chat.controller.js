const prisma =require('../config/prisma')

const getMessages=async(req,res)=>{
    console.log(req.params)
    try{

        const roomId=Number(req.params.roomId)
        console.log(roomId)
        if (!Number.isInteger(roomId) || roomId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Valid room ID is required",
            });
        }
        const membership = await prisma.roomMember.findUnique({
            where: {
                roomId_userId: {
                    roomId,
                    userId: req.user.id,
                },
            },
        });

        if (!membership) {
            return res.status(403).json({
                success: false,
                message: "You are not a member of this room",
            });
        }

        // Fetch messages
        const messages = await prisma.message.findMany({
            where: {
                roomId,
            },
            orderBy: {
                createdAt: "asc",
            },
            take: 50,
            select: {
                id: true,
                content: true,
                roomId: true,
                createdAt: true,
                sender: {
                    select: {
                        id: true,
                        name: true,
                    },
                },
            },
        });

        return res.status(200).json({
            success: true,
            messages,
        });



    }catch(err){
                console.error("Get messages error:", err);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch messages",
        });
    }

    
}

module.exports={getMessages}