import { getRoomMessages } from "../../api/chat.api";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Editor from "@monaco-editor/react";
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
} from "react-resizable-panels";

import {
  ArrowLeft,
  Code2,
  Copy,
  Download,
  Hand,
  Maximize2,
  MessageSquare,
  Mic,
  MonitorUp,
  Paperclip,
  PhoneOff,
  Play,
  ReceiptPoundSterling,
  Send,
  Smile,
  Users,
  Video,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { getRoomByInviteCode } from "../../api/room.api";
import { socket } from "../../api/socket";

const formatMessage = (message) => ({
  id: message.id,
  sender: message.sender?.name || "Unknown",
  senderId: message.sender?.id,
  time: new Date(message.createdAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  }),
  text: message.content,
});

export default function RoomPage() {
  const { inviteCode } = useParams();
  const navigate = useNavigate();

  const [localStream, setLocalStream] = useState(null);
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isMicOn, setIsMicOn] = useState(true);

  const [remoteStream, setRemoteStream] = useState(null);

  const peerConnectionRef = useRef(null);
  const remoteVideoRef = useRef(null);


  const localVideoRef = useRef(null);

  const [room, setRoom] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  const [code, setCode] = useState(
    '# Welcome to PeerConnect\n\nprint("Hello, PeerConnect!")\n'
  );

  const [language, setLanguage] = useState("python");
  const [chatMessage, setChatMessage] = useState("");
  const [messages, setMessages] = useState([]);

  // Live room presence
  const [onlineUserIds, setOnlineUserIds] = useState([]);
  const [onlineNotification, setOnlineNotification] = useState(null);

  const [allowEditing, setAllowEditing] = useState(true);
  const [allowRunCode, setAllowRunCode] = useState(true);
  const [allowChat, setAllowChat] = useState(true);


  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream]);

  useEffect(() => {
    let stream;

    const startCamera = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });

        setLocalStream(stream);

        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
      } catch (error) {
        console.error("Camera or microphone access failed:", error);
      }
    };

    startCamera();

    return () => {
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  // ==========================================
  // FETCH ROOM USING INVITE CODE
  // ==========================================
  useEffect(() => {
    let cancelled = false;

    const fetchRoom = async () => {
      if (!inviteCode) {
        setError("Room invite code is missing");
        setIsLoading(false);
        return;
      }

      try {
        setIsLoading(true);
        setError("");

        const response = await getRoomByInviteCode(inviteCode);
        const data = response.data;

        if (!data.success || !data.result) {
          throw new Error(data.message || "Failed to fetch room");
        }

        if (!cancelled) {
          setRoom(data.result);
        }
      } catch (err) {
        console.error("Fetch room error:", err);

        if (!cancelled) {
          setRoom(null);
          setError(
            err?.response?.data?.message ||
            err?.message ||
            "Unable to open room"
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    fetchRoom();

    return () => {
      cancelled = true;
    };
  }, [inviteCode]);

  // ==========================================
  // SOCKET.IO CONNECTION
  // ==========================================
  useEffect(() => {
    if (!room?.id) return;

    const fetchMessages = async () => {
      try {
        const roomId = room.id
        const response = await getRoomMessages(roomId);

        if (response.data.success) {
          console.log(response.data)
          setMessages(response.data.messages.map(formatMessage));
        }
      } catch (error) {
        console.error("Failed to fetch messages:", error);
      }
    };

    fetchMessages();
  }, [room?.id]);

const createPeerConnection = () => {
  const peerConnection = new RTCPeerConnection({
    iceServers: [
      {
        urls: "stun:stun.l.google.com:19302",
      },
    ],
  });

  if (localStream) {
    localStream.getTracks().forEach((track) => {
      peerConnection.addTrack(track, localStream);
    });
  }

  peerConnection.ontrack = (event) => {
    setRemoteStream(event.streams[0]);
  };

  peerConnection.onicecandidate = (event) => {
    if (event.candidate && room) {
      socket.emit("video-ice-candidate", {
        roomId: room.id,
        candidate: event.candidate,
      });
    }
  };

  peerConnectionRef.current = peerConnection;

  return peerConnection;
};


  useEffect(() => {
    if (!inviteCode) return;

    const handleConnect = () => {
      console.log("Socket connected:", socket.id);

      socket.emit("join-room", { inviteCode }, (response) => {
        console.log(response);

        if (response?.success) {
          console.log("Joined socket room successfully");
          console.log("Database room ID:", response.roomId);
        } else {
          console.error("Failed to join socket room:", response?.message);
        }
      });
    };

    const handleConnectError = (err) => {
      console.error("Socket connection error:", err.message);
    };

    // Initial snapshot: set the complete online-user list without notifications.
    const handleRoomPresence = (data) => {
      setOnlineUserIds((data?.onlineUserIds || []).map(String));
    };

    const handleReceiveMessage = (message) => {
      console.log(message)
      setMessages((previous) => {

        if (previous.some((item) => item.id === message.id)) {
          return previous;
        }

        return [...previous, formatMessage(message)];
      });
    };

    const handleCodeEditor = (data) => {
      setCode(data.code)
    }
    // Live updates: add/remove users and notify when someone comes online.
    const handlePresenceUpdate = (data) => {
      if (data?.userId == null) return;

      const userId = String(data.userId);

      setOnlineUserIds((previous) => {
        if (data.isOnline) {
          return previous.includes(userId)
            ? previous
            : [...previous, userId];
        }

        return previous.filter((id) => id !== userId);
      });

      if (data.isOnline) {
        setOnlineNotification({ userId, id: Date.now() });
      }
    };

    
const handleVideoOffer = async (data) => {
  console.log('hello')
  try {
    console.log("Video offer received:", data);

    // Create a connection for User B
    const peerConnection = createPeerConnection();

    // Read User A's invitation
    await peerConnection.setRemoteDescription(
      new RTCSessionDescription(data.offer)
    );

    // Create an answer
    const answer = await peerConnection.createAnswer();

    // Save the answer
    await peerConnection.setLocalDescription(answer);

    // Send the answer to User A

    console.log(room)
    socket.emit("video-answer", {
      roomId: room.id,
      answer: answer,
    });

    console.log("Video answer sent!");
  } catch (error) {
    console.error("Error handling video offer:", error);
  }
};

  const handleVideoAnswer = async (data) => {
    try {
      console.log("Video answer received:", data);

      await peerConnectionRef.current.setRemoteDescription(
        new RTCSessionDescription(data.answer)
      );

      console.log("Video connection answer accepted!");
    } catch (error) {
      console.error("Error handling video answer:", error);
    }
  };
  const handleIceCandidate = async (data) => {
  try {
    if (!peerConnectionRef.current) return;

    await peerConnectionRef.current.addIceCandidate(
      new RTCIceCandidate(data.candidate)
    );

    console.log("ICE candidate added successfully");

  } catch (error) {
    console.error("Error adding ICE candidate:", error);
  }
};
  


    socket.on("connect", handleConnect);
    socket.on("connect_error", handleConnectError);
    socket.on("room-presence", handleRoomPresence);
    socket.on("presence-update", handlePresenceUpdate);
    socket.on("receive-message", handleReceiveMessage);
    socket.on('code-update', handleCodeEditor)
    socket.on("video-offer", handleVideoOffer)
    socket.on("video-answer", handleVideoAnswer);
    socket.on("video-ice-candidate", handleIceCandidate);

    socket.connect();

    return () => {
      socket.off("connect", handleConnect);
      socket.off("connect_error", handleConnectError);
      socket.off("room-presence", handleRoomPresence);
      socket.off("presence-update", handlePresenceUpdate);
      socket.off("receive-message", handleReceiveMessage);
      socket.off('code-update', handleCodeEditor)
      socket.off("video-offer", handleVideoOffer);
      socket.off("video-answer", handleVideoAnswer);
      socket.off("video-ice-candidate", handleIceCandidate);



      socket.disconnect();
    };
  }, [inviteCode,room?.id, localStream]);

  // Automatically dismiss the online notification after four seconds.
  useEffect(() => {
    if (!onlineNotification) return;

    const timeoutId = setTimeout(() => {
      setOnlineNotification(null);
    }, 4000);

    return () => clearTimeout(timeoutId);
  }, [onlineNotification]);

  // ==========================================
  // LOADING AND ERROR SCREENS
  // ==========================================

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <p className="text-slate-500">Loading room...</p>
      </div>
    );
  }

  if (error || !room) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-50">
        <p className="text-red-500">
          {error || "Unable to open room"}
        </p>

        <Button
          onClick={() => navigate("/dashboard")}
          className="px-4 py-2"
        >
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Dashboard
        </Button>
      </div>
    );
  }

  
  const startVideoCall = async () => {
    if (!localStream || !room) return;

    const peerConnection = createPeerConnection();

    // Create a video call invitation
    const offer = await peerConnection.createOffer();

    // Save the invitation in our browser
    await peerConnection.setLocalDescription(offer);

    // Send the invitation to the other participant
    socket.emit("video-offer", {
      roomId: room.id,
      offer: offer,
    });
  };
  // ==========================================
  // ROOM PARTICIPANTS
  // ==========================================

  const participants = (room.members || []).map((member) => ({
    id: member.user.id,
    name: member.user.name,
    email: member.user.email,
    isHost: member.role === "OWNER",
    isOnline: onlineUserIds.includes(String(member.user.id)),
  }));

  // ==========================================
  // CHAT MESSAGE
  // ==========================================

  const sendMessage = (event) => {
    event.preventDefault();

    if (!allowChat || !chatMessage.trim()) return;

    if (!socket.connected) {
      console.error("Socket is not connected");
      return;
    }

    socket.emit(
      "send-message",
      {
        roomId: room.id,
        content: chatMessage.trim(),
      },
      (response) => {
        if (response?.success) {
          console.log("Message sent successfully:", response);
          setChatMessage("");
        } else {
          console.error("Message failed:", response?.message);
        }
      }
    );
  };

  const sendCode = (event) => {
    event.preventDefault();

    if (!allowChat || !chatMessage.trim()) return;

    if (!socket.connected) {
      console.error("Socket is not connected");
      return;
    }

    socket.emit(
      "code-change",
      {
        roomId: room.id,
        content: chatMessage.trim(),
      },
      (response) => {
        if (response?.success) {
          console.log("Message sent successfully:", response);
          setChatMessage("");
        } else {
          console.error("Message failed:", response?.message);
        }
      }
    );
  };

  // ==========================================
  // COPY INVITE CODE
  // ==========================================

  const copyInviteCode = async () => {
    try {
      await navigator.clipboard.writeText(room.inviteCode);
    } catch (err) {
      console.error("Unable to copy invite code:", err);
    }
  };

  // ==========================================
  // COPY EDITOR CONTENT
  // ==========================================

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch (err) {
      console.error("Unable to copy code:", err);
    }
  };

  // ==========================================
  // DOWNLOAD CODE
  // ==========================================

  const downloadCode = () => {
    const extensions = {
      python: "py",
      javascript: "js",
      java: "java",
      cpp: "cpp",
    };

    const extension = extensions[language] || "txt";
    const blob = new Blob([code], {
      type: "text/plain;charset=utf-8",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `main.${extension}`;
    link.click();

    URL.revokeObjectURL(url);
  };

  // ==========================================
  // RUN CODE PLACEHOLDER
  // ==========================================

  const runCode = () => {
    if (!allowRunCode) return;

    console.log("Code execution request:", { language, code });
    alert("Code execution backend is not connected yet.");
  };

  // ==========================================
  // RETURN UI
  // ==========================================

  return (
    <div className="h-screen flex flex-col bg-slate-50 overflow-hidden">
      {onlineNotification && (
        <div
          key={onlineNotification.id}
          className="fixed top-16 right-4 z-50 bg-white border border-slate-200 shadow-lg rounded-lg px-4 py-3 flex items-center gap-3"
          role="status"
          aria-live="polite"
        >
          <div className="w-2.5 h-2.5 bg-green-500 rounded-full shrink-0" />
          <p className="text-sm text-slate-700">
            {room.members?.find(
              (member) => String(member.user.id) === onlineNotification.userId
            )?.user.name || "A participant"} is online
          </p>
          <button
            type="button"
            onClick={() => setOnlineNotification(null)}
            className="text-slate-400 hover:text-slate-700 ml-2"
            aria-label="Dismiss notification"
          >
            ×
          </button>
        </div>
      )}

      {/* ==========================================
          TOP NAVBAR
      ========================================== */}

      <header className="h-14 bg-white border-b border-slate-200 flex items-center justify-between px-4 shrink-0">
        <div className="flex items-center gap-4">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate("/dashboard")}
          >
            <ArrowLeft className="w-4 h-4" />
          </Button>

          <div className="flex items-center gap-2">
            <div className="bg-primary/10 p-1 rounded">
              <Code2 className="w-5 h-5 text-primary" />
            </div>

            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-900">
                  {room.name}
                </span>

                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-green-100 text-green-700 uppercase tracking-wider">
                  Live
                </span>
              </div>

              {room.description && (
                <p className="text-[10px] text-slate-500 truncate max-w-[250px]">
                  {room.description}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="flex items-center gap-3 text-sm text-slate-500 mr-2">
            <span className="flex items-center gap-1">
              <Users className="w-4 h-4" />
              {participants.length}
            </span>
          </div>

          <Button
            variant="outline"
            size="sm"
            className="hidden sm:flex"
            onClick={copyInviteCode}
          >
            <Copy className="w-4 h-4 mr-2" />
            Copy Invite
          </Button>

          <Button
            variant="destructive"
            size="sm"
            onClick={() => navigate("/dashboard")}
          >
            Leave Room
          </Button>
        </div>
      </header>

      {/* ==========================================
          MAIN WORKSPACE
      ========================================== */}

      <div className="flex-1 min-h-0 overflow-hidden">
        <PanelGroup direction="horizontal" className="h-full">

          {/* ==========================================
              LEFT SIDEBAR: PARTICIPANTS
          ========================================== */}

          <Panel
            defaultSize={15}
            minSize={12}
            maxSize={20}
            className="bg-white border-r border-slate-200 flex flex-col"
          >
            <div className="p-3 border-b border-slate-100 font-semibold text-sm flex items-center justify-between">
              <span>Participants ({participants.length})</span>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {participants.map((participant) => (
                <div
                  key={participant.id}
                  className="flex items-center gap-3 p-2 hover:bg-slate-50 rounded-lg group cursor-pointer"
                >
                  <div className="relative shrink-0">
                    <img
                      src={`https://i.pravatar.cc/150?u=${participant.id}`}
                      alt={participant.name}
                      className="w-8 h-8 rounded-full bg-slate-100"
                    />

                    {participant.isOnline && (
                      <div className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-green-500 border-2 border-white rounded-full" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {participant.name}
                      </p>

                      {participant.isHost && (
                        <span className="text-[10px] text-primary bg-primary/10 px-1 rounded">
                          Host
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-500">
                      {participant.isOnline ? "Online" : "Offline"}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* HOST CONTROLS */}

            <div className="p-4 border-t border-slate-200 bg-slate-50/50 space-y-4">
              <h4 className="text-xs font-semibold text-slate-500 uppercase">
                Host Controls
              </h4>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">
                    Allow Editing
                  </span>

                  <input
                    type="checkbox"
                    checked={allowEditing}
                    onChange={(event) =>
                      setAllowEditing(event.target.checked)
                    }
                    className="toggle-checkbox"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">
                    Allow Run Code
                  </span>

                  <input
                    type="checkbox"
                    checked={allowRunCode}
                    onChange={(event) =>
                      setAllowRunCode(event.target.checked)
                    }
                    className="toggle-checkbox"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">
                    Allow Chat
                  </span>

                  <input
                    type="checkbox"
                    checked={allowChat}
                    onChange={(event) =>
                      setAllowChat(event.target.checked)
                    }
                    className="toggle-checkbox"
                  />
                </div>
              </div>

              <Button
                variant="outline"
                className="w-full text-destructive hover:bg-destructive/10 border-destructive/20 h-8 text-xs"
                onClick={() =>
                  alert("Participant removal is not implemented yet.")
                }
              >
                Kick Participant
              </Button>
            </div>
          </Panel>

          <PanelResizeHandle className="w-1.5 bg-slate-100 hover:bg-primary/20 transition-colors cursor-col-resize active:bg-primary" />

          {/* ==========================================
              CENTER PANEL: VIDEO + OUTPUT
          ========================================== */}

          <Panel
            defaultSize={35}
            minSize={25}
            className="flex flex-col bg-slate-100"
          >
            <PanelGroup direction="vertical">

              {/* VIDEO CALL */}

              <Panel
                defaultSize={60}
                minSize={30}
                className="flex flex-col relative bg-slate-900"
              >
                <div className="absolute top-3 left-3 z-10 text-white font-medium text-sm flex items-center gap-2">
                  <Video className="w-4 h-4" />
                  Video Call
                </div>

                <div className="flex-1 min-h-0 p-2 mt-8">
                  <div className="relative h-full bg-slate-800 rounded-lg overflow-hidden flex items-center justify-center">

                    <video
                      ref={localVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />

                    <div className="absolute bottom-2 left-2 bg-black/50 px-2 py-1 rounded text-white text-xs">
                      You
                    </div>

                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 h-full">

                  {/* Your video */}
                  <div className="relative bg-slate-800 rounded-lg overflow-hidden">
                    <video
                      ref={localVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-2 left-2 text-white text-xs">
                      You
                    </span>
                  </div>

                  {/* Other participant's video */}
                  <div className="relative bg-slate-800 rounded-lg overflow-hidden">
                    <video
                      ref={remoteVideoRef}
                      autoPlay
                      playsInline
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-2 left-2 text-white text-xs">
                      Participant
                    </span>
                  </div>

                  <button onClick={startVideoCall}>
  Start Call
</button>

                </div>
                {/* VIDEO CONTROLS */}

                <div className="h-14 shrink-0 bg-slate-900 border-t border-slate-800 flex items-center justify-center gap-3">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-white hover:bg-slate-800 rounded-full h-10 w-10 bg-slate-800"
                    onClick={() =>
                      alert("Microphone integration is not implemented yet.")
                    }
                  >
                    <Mic className="w-5 h-5" />
                  </Button>

                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-white hover:bg-slate-800 rounded-full h-10 w-10 bg-slate-800"
                    onClick={() =>
                      alert("Camera integration is not implemented yet.")
                    }
                  >
                    <Video className="w-5 h-5" />
                  </Button>

                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-white hover:bg-slate-800 rounded-full h-10 w-10"
                    onClick={() =>
                      alert("Screen sharing is not implemented yet.")
                    }
                  >
                    <MonitorUp className="w-5 h-5" />
                  </Button>

                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-white hover:bg-slate-800 rounded-full h-10 w-10"
                    onClick={() =>
                      alert("Raise hand is not implemented yet.")
                    }
                  >
                    <Hand className="w-5 h-5" />
                  </Button>

                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-white hover:bg-red-600/90 rounded-full h-10 w-10 bg-red-600"
                    onClick={() => navigate("/dashboard")}
                  >
                    <PhoneOff className="w-5 h-5" />
                  </Button>
                </div>
              </Panel>

              <PanelResizeHandle className="h-1.5 bg-slate-200 hover:bg-primary/20 transition-colors cursor-row-resize active:bg-primary" />

              {/* COMPILER OUTPUT */}

              <Panel
                defaultSize={40}
                minSize={20}
                className="bg-white flex flex-col"
              >
                <div className="flex items-center gap-4 px-4 h-10 border-b border-slate-100 text-sm font-medium">
                  <button className="text-primary border-b-2 border-primary h-full px-1">
                    Output
                  </button>

                  <button
                    className="text-slate-500 hover:text-slate-900 h-full px-1"
                    onClick={() =>
                      alert("Terminal integration is not implemented yet.")
                    }
                  >
                    Terminal
                  </button>

                  <button
                    className="text-slate-500 hover:text-slate-900 h-full px-1"
                    onClick={() =>
                      alert("Compiler error reporting is not implemented yet.")
                    }
                  >
                    Errors
                  </button>

                  <button
                    className="ml-auto text-xs text-slate-400 hover:text-slate-900"
                    onClick={() => { }}
                  >
                    Clear
                  </button>
                </div>

                <div className="flex-1 p-4 bg-slate-50 font-mono text-sm overflow-y-auto">
                  <div className="text-slate-400">
                    No code executed yet.
                  </div>
                </div>
              </Panel>
            </PanelGroup>
          </Panel>

          <PanelResizeHandle className="w-1.5 bg-slate-200 hover:bg-primary/20 transition-colors cursor-col-resize active:bg-primary" />

          {/* ==========================================
              CODE EDITOR
          ========================================== */}

          <Panel
            defaultSize={35}
            minSize={20}
            className="bg-white flex flex-col border-l border-slate-200"
          >
            <div className="h-10 border-b border-slate-200 flex items-center justify-between px-3 bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="px-3 py-1 bg-white border border-slate-200 rounded-md text-sm font-medium text-slate-700 flex items-center gap-2 shadow-sm">
                  main.
                  {language === "javascript"
                    ? "js"
                    : language === "cpp"
                      ? "cpp"
                      : language === "java"
                        ? "java"
                        : "py"}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={language}
                  onChange={(event) => setLanguage(event.target.value)}
                  className="h-7 text-xs border border-slate-200 rounded px-2 outline-none"
                >
                  <option value="python">Python</option>
                  <option value="javascript">JavaScript</option>
                  <option value="cpp">C++</option>
                  <option value="java">Java</option>
                </select>

                <Button
                  size="sm"
                  className="h-7 px-3 bg-primary hover:bg-primary/90 text-xs"
                  onClick={runCode}
                  disabled={!allowRunCode}
                >
                  <Play className="w-3 h-3 mr-1" />
                  Run
                </Button>

                <div className="w-px h-4 bg-slate-300 mx-1" />

                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={copyCode}
                  title="Copy code"
                >
                  <Copy className="w-3.5 h-3.5" />
                </Button>

                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={downloadCode}
                  title="Download code"
                >
                  <Download className="w-3.5 h-3.5" />
                </Button>

                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() =>
                    alert("Editor fullscreen is not implemented yet.")
                  }
                  title="Maximize editor"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            <div className="flex-1 min-h-0 w-full relative">
              <Editor
                height="100%"
                language={language}
                theme="light"
                value={code}
                onChange={(value) => {
                  const updatedCode = value || "";

                  setCode(updatedCode);

                  if (socket.connected && room?.id) {
                    socket.emit("code-change", {
                      roomId: room.id,
                      code: updatedCode,
                    });
                  }
                }} options={{
                  minimap: { enabled: false },
                  fontSize: 14,
                  wordWrap: "on",
                  lineNumbersMinChars: 3,
                  folding: true,
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  readOnly: !allowEditing,
                }}
              />
            </div>
          </Panel>

          <PanelResizeHandle className="w-1.5 bg-slate-200 hover:bg-primary/20 transition-colors cursor-col-resize active:bg-primary" />

          {/* ==========================================
              CHAT
          ========================================== */}

          <Panel
            defaultSize={15}
            minSize={15}
            maxSize={25}
            className="bg-white flex flex-col border-l border-slate-200"
          >
            <div className="p-3 border-b border-slate-100 font-semibold text-sm flex items-center gap-2 shrink-0">
              <MessageSquare className="w-4 h-4 text-slate-500" />
              Chat
            </div>

            {/* MESSAGES */}

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {messages.map((message) => (
                <div key={message.id} className="flex gap-3">
                  <img
                    src={`https://i.pravatar.cc/150?u=${message.id}`}
                    alt={message.sender}
                    className="w-8 h-8 rounded-full shrink-0"
                  />

                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2 mb-1">
                      <span className="font-semibold text-sm text-slate-900">
                        {message.sender}
                      </span>

                      <span className="text-[10px] text-slate-400">
                        {message.time}
                      </span>
                    </div>

                    <p className="text-sm text-slate-700 bg-slate-100 rounded-tr-xl rounded-b-xl px-3 py-2 break-words">
                      {message.text}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* CHAT INPUT */}

            <div className="p-3 border-t border-slate-200 bg-white shrink-0">
              <form
                className="relative flex items-center border border-slate-200 rounded-xl bg-slate-50 overflow-hidden focus-within:ring-2 focus-within:ring-primary/20 focus-within:border-primary transition-all"
                onSubmit={sendMessage}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-10 w-10 text-slate-400 hover:text-slate-600 rounded-none shrink-0"
                  onClick={() =>
                    alert("File attachments are not implemented yet.")
                  }
                >
                  <Paperclip className="w-4 h-4" />
                </Button>

                <input
                  type="text"
                  value={chatMessage}
                  onChange={(event) =>
                    setChatMessage(event.target.value)
                  }
                  placeholder={
                    allowChat ? "Type a message..." : "Chat is disabled"
                  }
                  disabled={!allowChat}
                  className="flex-1 min-w-0 bg-transparent border-none outline-none text-sm px-2 py-3"
                />

                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-10 w-10 text-slate-400 hover:text-slate-600 rounded-none shrink-0"
                  onClick={() =>
                    alert("Emoji picker is not implemented yet.")
                  }
                >
                  <Smile className="w-4 h-4" />
                </Button>

                <Button
                  type="submit"
                  size="icon"
                  disabled={!allowChat || !chatMessage.trim()}
                  className="h-10 w-10 rounded-none shrink-0 text-primary hover:bg-primary/10 hover:text-primary bg-transparent"
                >
                  <Send className="w-4 h-4" />
                </Button>
              </form>
            </div>
          </Panel>
        </PanelGroup>
      </div>
    </div>
  );
}
