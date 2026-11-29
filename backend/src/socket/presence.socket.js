const roomPresence=new Map()

const addSocketToRoom=(roomId,userId,socketId)=>{
    const roomName= `room-${roomId}`

if (!roomPresence.has(roomName)){
    roomPresence.set(roomName,new Map())
}

const users= roomPresence.get(roomName)

if(!users.has(String(userId))){
    users.set(String(userId),new Set())
}

const userSockets=users.get(String(userId))

const wasOffline=userSockets.size===0
userSockets.add(socketId)
console.log(wasOffline)

return wasOffline
}

const removeSocketFromRoom = (roomId, userId, socketId) => {
    const roomName = `room-${roomId}`;

    if (!roomPresence.has(roomName)) {
        return false;
    }

    const users = roomPresence.get(roomName);

    if (!users.has(String(userId))) {
        return false;
    }

    const userSockets = users.get(String(userId));

    userSockets.delete(socketId);

    if (userSockets.size === 0) {
        users.delete(String(userId));

        if (users.size === 0) {
            roomPresence.delete(roomName);
        }

        return true;
    }

    return false;
};
const getOnlineUserIds = (roomId) => {
    const roomName = `room-${roomId}`;

    const users = roomPresence.get(roomName);
    console.log(roomPresence)

    if (!users) {
        return [];
    }

    return Array.from(users.keys());
};

module.exports={
    addSocketToRoom,
    removeSocketFromRoom,
    getOnlineUserIds
}