
const registerVideoCallHandlers = (io, socket) => {

  // User A sends a call offer to User B
  socket.on("video-offer", (data) => {
    // Implementation coming next
  });

  // User B sends an answer to User A
  socket.on("video-answer", (data) => {
    // Implementation coming next
  });

  // Exchange network connection information
  socket.on("video-ice-candidate", (data) => {
    // Implementation coming next
  });

};

module.exports = registerVideoCallHandlers;
