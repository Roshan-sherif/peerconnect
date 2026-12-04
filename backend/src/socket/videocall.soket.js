
const registerVideoCallHandlers = (io, socket) => {

  // User A sends a call offer to User B
  socket.on("video-offer", (data) => {
    try {
      const { roomId, offer } = data
      if (!roomId || !offer) return;
      const roomName = `room-${roomId}`

      if (!socket.rooms.has(roomName)) return

      socket.to(roomName).emit('video-offer', {
        offer,
        fromUserId: socket.user.id
      })
      console.log("Video offer sent to room:", roomId);
    } catch (err) {
      console.error('video offer error', err)
    }
    // Exchange network connection information

  })
    // User B sends an answer to User A

  socket.on("video-answer", (data) => {
    console.log("hello")
    try {
      const { roomId, answer } = data;

      if (!roomId || !answer) return;

      const roomName = `room-${roomId}`;

      // Check whether the sender joined this room
    if (!socket.rooms.has(roomName)) {
      console.log("Socket has NOT joined:", roomName);
      return;
    }

      // Send the answer to the other participant
      socket.to(roomName).emit("video-answer", {
        answer,
        fromUserId: socket.user.id,
      });

      console.log("Video answer sent to room:", roomId);
    } catch (error) {
      console.error("Video answer error:", error);
    }
  });

  socket.on("video-ice-candidate", (data) => {
  try {
    const { roomId, candidate } = data;

    if (!roomId || !candidate) return;

    const roomName = `room-${roomId}`;

    if (!socket.rooms.has(roomName)) return;

    socket.to(roomName).emit("video-ice-candidate", {
      candidate,
      fromUserId: socket.user.id,
    });

    console.log("ICE candidate sent to room:", roomId);

  } catch (error) {
    console.error("ICE candidate error:", error);
  }
  });
}



module.exports = registerVideoCallHandlers;
