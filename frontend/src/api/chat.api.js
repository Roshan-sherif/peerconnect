import API from "./axios";

export const getRoomMessages = (roomId) =>
  API.get(`/chat/${roomId}/messages`, {
    withCredentials: true,
  });