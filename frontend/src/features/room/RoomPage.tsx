/**
 * PeerConnect – RoomPage (single file)
 *
 * Everything lives in this one file, split into clearly separated sections:
 *   1. Constants + helpers
 *   2. Theme (light default, dark toggle, persisted)
 *   3. Workspace layout model (presets, close/minimize/maximize/restore, move, reset, persisted)
 *   4. Hooks: useLocalMedia, useWebRTC (per-peer map + ICE queue), useFileSystem (multi-file + sync ops)
 *   5. UI primitives (IconBtn, Dropdown, PanelFrame, ...)
 *   6. Panels (Explorer, Editor, Output, Video, Chat, People)
 *   7. Workspace renderer + RoomPage container
 *
 * Existing Socket.IO events are preserved:
 *   join-room, send-message, receive-message, code-change, code-update,
 *   room-presence, presence-update, video-offer, video-answer, video-ice-candidate
 *
 * NEW events (need a backend relay – see notes delivered with this file):
 *   file-op        { roomId, op }   -> broadcast to other members in the room
 *   files-request  { roomId }       -> broadcast; peers answer with files-state
 *   files-state    { roomId, files, folders }
 *   video-hangup   { roomId }       -> broadcast
 * Optional: video-* payloads may carry `from` / `to` to enable more than one remote peer.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Editor from "@monaco-editor/react";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  File as FileIcon,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GripVertical,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  MonitorUp,
  Moon,
  MoreHorizontal,
  Pencil,
  Phone,
  PhoneOff,
  Pin,
  PinOff,
  Play,
  RotateCcw,
  Save,
  Send,
  Settings2,
  Sun,
  Terminal,
  Trash2,
  Users,
  Video,
  VideoOff,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";

import { getRoomMessages } from "../../api/chat.api";
import { getRoomByInviteCode } from "../../api/room.api";
import { socket } from "../../api/socket";

/* ========================================================================== */
/* 1. Constants and helpers                                                   */
/* ========================================================================== */

const INITIAL_CODE = `# Welcome to PeerConnect

print("Hello, PeerConnect!")
`;

const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];
const DEFAULT_PEER = "peer"; // used while the backend does not tag signaling with `from`

const MAIN_ID = "file-main"; // same id on every client => legacy code-change/code-update maps to it
const EXT_LANG = {
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  html: "html",
  css: "css",
  json: "json",
  py: "python",
  java: "java",
  cpp: "cpp",
  md: "markdown",
  txt: "plaintext",
};
const languageFor = (path = "") =>
  EXT_LANG[path.split(".").pop()?.toLowerCase()] || "plaintext";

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

const getInitials = (name = "") =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "?";

const normPath = (p = "") =>
  p
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+|\/+$/g, "");
const baseName = (p) => p.split("/").pop();
const parentOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const ancestorsOf = (p) => {
  const parts = p.split("/");
  parts.pop();
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
};
const makeId = () =>
  `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const readStorage = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const writeStorage = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
};

/* ========================================================================== */
/* 2. Theme                                                                   */
/* ========================================================================== */

const THEME_KEY = "pc-theme";

/* All colors come from these variables. No hardcoded colors in components. */
const THEME_CSS = `
.pc-root{
  --pc-bg:#f3f4f6; --pc-s1:#ffffff; --pc-s2:#f7f8fa; --pc-bd:#e3e6eb;
  --pc-tx:#1d2330; --pc-mu:#6a7384; --pc-ac:#4f46e5; --pc-ac-soft:#eceeff;
  --pc-danger:#dc2626; --pc-danger-soft:#fdeaea; --pc-ok:#059669; --pc-hover:#eceef2;
  --pc-video:#232a38; --pc-video-tx:#e6e9ef; --pc-shadow:0 8px 24px rgba(20,28,45,.12);
  background:var(--pc-bg); color:var(--pc-tx);
}
.pc-root.pc-dark{
  --pc-bg:#0b1120; --pc-s1:#111827; --pc-s2:#0d1422; --pc-bd:#1f2937;
  --pc-tx:#e5e7eb; --pc-mu:#8b95a7; --pc-ac:#818cf8; --pc-ac-soft:#1e2342;
  --pc-danger:#f87171; --pc-danger-soft:#3a1c22; --pc-ok:#34d399; --pc-hover:#1b2536;
  --pc-video:#0f172a; --pc-video-tx:#e6e9ef; --pc-shadow:0 8px 24px rgba(0,0,0,.5);
}
.pc-root *{ scrollbar-width:thin; scrollbar-color:var(--pc-bd) transparent; }
.pc-bg{background:var(--pc-bg)} .pc-s1{background:var(--pc-s1)} .pc-s2{background:var(--pc-s2)}
.pc-bd{border-color:var(--pc-bd)} .pc-tx{color:var(--pc-tx)} .pc-mu{color:var(--pc-mu)}
.pc-hv:hover{background:var(--pc-hover)} .pc-ac{color:var(--pc-ac)}
.pc-acbg{background:var(--pc-ac);color:#fff} .pc-acbg:hover{filter:brightness(1.08)}
.pc-acsoft{background:var(--pc-ac-soft);color:var(--pc-ac)}
.pc-danger{color:var(--pc-danger)} .pc-dangersoft{background:var(--pc-danger-soft);color:var(--pc-danger)}
.pc-dangerbg{background:var(--pc-danger);color:#fff} .pc-dangerbg:hover{filter:brightness(1.08)}
.pc-ok{color:var(--pc-ok)} .pc-okbg{background:var(--pc-ok);color:#fff} .pc-okbg:hover{filter:brightness(1.08)}
.pc-okdot{background:var(--pc-ok)} .pc-shadow{box-shadow:var(--pc-shadow)}
.pc-video{background:var(--pc-video);color:var(--pc-video-tx)}
.pc-input{background:var(--pc-s2);border:1px solid var(--pc-bd);color:var(--pc-tx);outline:none}
.pc-input:focus{border-color:var(--pc-ac)} .pc-input::placeholder{color:var(--pc-mu)}
.pc-speaking{box-shadow:0 0 0 2px var(--pc-ok)}
.pc-handle{background:var(--pc-bd);border-radius:9999px;transition:background .15s}
.pc-handle:hover,.pc-handle[data-resize-handle-active="pointer"]{background:var(--pc-ac)}
.pc-btn:disabled{opacity:.45;cursor:not-allowed}
.pc-drop-before{box-shadow:inset 0 3px 0 var(--pc-ac);background:color-mix(in srgb,var(--pc-ac) 14%,transparent)}
.pc-drop-after{box-shadow:inset 0 -3px 0 var(--pc-ac);background:color-mix(in srgb,var(--pc-ac) 14%,transparent)}
.pc-tile-btn{background:rgba(0,0,0,.55);color:#fff}
`;

function useTheme() {
  const [theme, setTheme] = useState(() =>
    readStorage(THEME_KEY) === "dark" ? "dark" : "light"
  ); // light is the default
  useEffect(() => writeStorage(THEME_KEY, theme), [theme]);
  const toggle = useCallback(
    () => setTheme((t) => (t === "dark" ? "light" : "dark")),
    []
  );
  return { theme, toggle };
}

/* ========================================================================== */
/* 3. Workspace layout model                                                  */
/* ========================================================================== */

const LAYOUT_KEY = "pc-layout-v2";
const SAVED_LAYOUTS_KEY = "pc-saved-layouts-v1";
const PANEL_ORDER = ["files", "editor", "output", "video", "chat"];
const COLUMNS = ["left", "center", "right"];
const COLUMN_LABEL = { left: "Left", center: "Center", right: "Right" };
const COLUMN_WEIGHT = { left: 18, center: 52, right: 30 };
const DEFAULT_ARRANGEMENT = {
  left: ["files"],
  center: ["editor", "output"],
  right: ["video", "chat"],
};
const PANEL_META = {
  files: { title: "Explorer", short: "Files", icon: FolderTree, weight: 60 },
  editor: { title: "Editor", short: "Code", icon: Code2, weight: 72 },
  output: { title: "Output", short: "Output", icon: Terminal, weight: 28 },
  video: { title: "Video room", short: "Video", icon: Video, weight: 55 },
  chat: { title: "Chat & people", short: "Chat", icon: MessageSquare, weight: 45 },
};

const only = (ids) =>
  Object.fromEntries(PANEL_ORDER.map((id) => [id, ids.includes(id)]));
const PRESETS = {
  full: { label: "Full workspace", visible: only(PANEL_ORDER) },
  code: { label: "Code focus", visible: only(["files", "editor", "output"]) },
  chatVideo: { label: "Chat + video", visible: only(["video", "chat"]) },
  video: { label: "Video call only", visible: only(["video"]) },
  chat: { label: "Chat only", visible: only(["chat"]) },
};

const cloneArrangement = (a) =>
  Object.fromEntries(COLUMNS.map((c) => [c, [...a[c]]]));
const validArrangement = (a) =>
  !!a &&
  COLUMNS.every((c) => Array.isArray(a[c])) &&
  COLUMNS.flatMap((c) => a[c]).sort().join() === [...PANEL_ORDER].sort().join();

/* Moves `id` into `column`, before/after `targetId` (or to the end of the column). */
function placePanel(arrangement, id, column, targetId = null, after = false) {
  const next = Object.fromEntries(
    COLUMNS.map((c) => [c, arrangement[c].filter((x) => x !== id)])
  );
  const list = next[column];
  let index = list.length;
  if (targetId && list.includes(targetId)) index = list.indexOf(targetId) + (after ? 1 : 0);
  list.splice(index, 0, id);
  return next;
}

const makeLayout = (preset = "full") => ({
  preset,
  visible: { ...PRESETS[preset].visible },
  minimized: {},
  maximized: null,
  arrangement: cloneArrangement(DEFAULT_ARRANGEMENT),
  version: 0,
});

function useViewportMode() {
  const get = () =>
    window.innerWidth < 640 ? "mobile" : window.innerWidth < 1024 ? "tablet" : "desktop";
  const [mode, setMode] = useState(get);
  useEffect(() => {
    const onResize = () => setMode(get());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return mode;
}

function useWorkspaceLayout() {
  const [state, setState] = useState(() => {
    try {
      const saved = JSON.parse(readStorage(LAYOUT_KEY) || "null");
      if (saved?.visible && validArrangement(saved.arrangement))
        return { ...makeLayout("full"), ...saved, maximized: null };
    } catch {
      /* ignore corrupt data */
    }
    return makeLayout("full");
  });
  const [savedLayouts, setSavedLayouts] = useState(() => {
    try {
      const list = JSON.parse(readStorage(SAVED_LAYOUTS_KEY) || "[]");
      return Array.isArray(list)
        ? list.filter((l) => l?.name && l.visible && validArrangement(l.arrangement))
        : [];
    } catch {
      return [];
    }
  });
  const [dragging, setDragging] = useState(null);
  const dragIdRef = useRef(null);
  const stateRef = useRef(state);
  const savedRef = useRef(savedLayouts);
  stateRef.current = state;
  savedRef.current = savedLayouts;

  useEffect(() => writeStorage(LAYOUT_KEY, JSON.stringify(state)), [state]);
  useEffect(() => writeStorage(SAVED_LAYOUTS_KEY, JSON.stringify(savedLayouts)), [savedLayouts]);

  // Presets only change which panels are visible; the user's arrangement is kept.
  const applyPreset = useCallback(
    (name) =>
      setState((s) => ({
        ...s,
        preset: name,
        visible: { ...PRESETS[name].visible },
        minimized: {},
        maximized: null,
      })),
    []
  );
  const openPanel = useCallback(
    (id) =>
      setState((s) => ({
        ...s,
        preset: "custom",
        visible: { ...s.visible, [id]: true },
        minimized: { ...s.minimized, [id]: false },
      })),
    []
  );
  const closePanel = useCallback(
    (id) =>
      setState((s) => ({
        ...s,
        preset: "custom",
        visible: { ...s.visible, [id]: false },
        maximized: s.maximized === id ? null : s.maximized,
      })),
    []
  );
  const togglePanel = useCallback(
    (id) =>
      setState((s) => {
        const on = !s.visible[id];
        return {
          ...s,
          preset: "custom",
          visible: { ...s.visible, [id]: on },
          minimized: { ...s.minimized, [id]: false },
          maximized: !on && s.maximized === id ? null : s.maximized,
        };
      }),
    []
  );
  const minimizePanel = useCallback(
    (id) =>
      setState((s) => ({
        ...s,
        minimized: { ...s.minimized, [id]: true },
        maximized: s.maximized === id ? null : s.maximized,
      })),
    []
  );
  const restorePanel = useCallback(
    (id) =>
      setState((s) => ({
        ...s,
        minimized: { ...s.minimized, [id]: false },
        maximized: s.maximized === id ? null : s.maximized,
      })),
    []
  );
  const toggleMaximize = useCallback(
    (id) =>
      setState((s) => ({
        ...s,
        minimized: { ...s.minimized, [id]: false },
        maximized: s.maximized === id ? null : id,
      })),
    []
  );
  const movePanel = useCallback(
    (id, column) =>
      setState((s) => ({
        ...s,
        preset: "custom",
        arrangement: placePanel(s.arrangement, id, column),
      })),
    []
  );
  const moveStep = useCallback(
    (id, direction) =>
      setState((s) => {
        const column = COLUMNS.find((c) => s.arrangement[c].includes(id));
        const list = [...s.arrangement[column]];
        const from = list.indexOf(id);
        let to = from + direction;
        while (list[to] && !s.visible[list[to]]) to += direction;
        if (!list[to]) return s;
        [list[from], list[to]] = [list[to], list[from]];
        return { ...s, preset: "custom", arrangement: { ...s.arrangement, [column]: list } };
      }),
    []
  );

  /* Drag and drop (HTML5 drag events; the Move menu is the touch fallback) */
  const endDrag = useCallback(() => {
    dragIdRef.current = null;
    setDragging(null);
  }, []);
  const beginDrag = useCallback((id) => {
    dragIdRef.current = id;
    // Defer so the browser can start the drag before overlays are rendered.
    setTimeout(() => {
      if (dragIdRef.current === id) setDragging(id);
    }, 0);
  }, []);
  const drop = useCallback(
    (column, targetId = null, after = false) => {
      const id = dragIdRef.current;
      if (!id) return;
      setState((s) => ({
        ...s,
        preset: "custom",
        arrangement: placePanel(s.arrangement, id, column, targetId, after),
        visible: { ...s.visible, [id]: true },
        minimized: { ...s.minimized, [id]: false },
      }));
      endDrag();
    },
    [endDrag]
  );

  /* Named layouts */
  const saveCurrent = useCallback((name) => {
    const { visible, arrangement } = stateRef.current;
    setSavedLayouts((prev) => [
      ...prev.filter((l) => l.name !== name),
      { name, visible: { ...visible }, arrangement: cloneArrangement(arrangement) },
    ]);
    setState((s) => ({ ...s, preset: `saved:${name}` }));
  }, []);
  const applySaved = useCallback((name) => {
    const found = savedRef.current.find((l) => l.name === name);
    if (!found) return;
    setState((s) => ({
      ...s,
      preset: `saved:${name}`,
      visible: { ...found.visible },
      arrangement: cloneArrangement(found.arrangement),
      minimized: {},
      maximized: null,
    }));
  }, []);
  const deleteSaved = useCallback(
    (name) => setSavedLayouts((prev) => prev.filter((l) => l.name !== name)),
    []
  );

  const reset = useCallback(
    () => setState((s) => ({ ...makeLayout("full"), version: s.version + 1 })),
    []
  );

  return {
    state,
    dragging,
    savedLayouts,
    applyPreset,
    openPanel,
    closePanel,
    togglePanel,
    minimizePanel,
    restorePanel,
    toggleMaximize,
    movePanel,
    moveStep,
    beginDrag,
    endDrag,
    drop,
    saveCurrent,
    applySaved,
    deleteSaved,
    reset,
  };
}

/* ========================================================================== */
/* 4a. Hook: local media                                                      */
/* ========================================================================== */

function useLocalMedia() {
  const [stream, setStream] = useState(null);
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isMicOn, setIsMicOn] = useState(true);
  const [mediaError, setMediaError] = useState("");

  useEffect(() => {
    let active = true;
    let acquired;

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Camera and microphone require HTTPS or localhost.");
        }
        acquired = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
        if (!active) {
          acquired.getTracks().forEach((t) => t.stop());
          return;
        }
        setStream(acquired);
        setIsCameraOn(true);
        setIsMicOn(true);
      } catch (err) {
        console.error("Unable to access camera/microphone:", err);
        if (active) setMediaError(err.message || "Camera unavailable");
      }
    })();

    return () => {
      active = false;
      acquired?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const toggleMic = useCallback(() => {
    setIsMicOn((on) => {
      stream?.getAudioTracks().forEach((t) => (t.enabled = !on));
      return !on;
    });
  }, [stream]);

  const toggleCamera = useCallback(() => {
    setIsCameraOn((on) => {
      stream?.getVideoTracks().forEach((t) => (t.enabled = !on));
      return !on;
    });
  }, [stream]);

  return { stream, isCameraOn, isMicOn, mediaError, toggleMic, toggleCamera };
}

/* ========================================================================== */
/* 4b. Hook: WebRTC (per-peer connection map, ICE queue, hang-up)             */
/* ========================================================================== */

function useWebRTC({ roomId, localStream }) {
  const peersRef = useRef(new Map());
  const pendingIceRef = useRef(new Map());
  const roomIdRef = useRef(roomId);
  const localStreamRef = useRef(localStream);
  const [remoteStreams, setRemoteStreams] = useState({});
  const [callActive, setCallActive] = useState(false);
  const [screenStream, setScreenStream] = useState(null);
  const screenRef = useRef(null);

  useEffect(() => {
    roomIdRef.current = roomId;
  }, [roomId]);
  useEffect(() => {
    localStreamRef.current = localStream;
  }, [localStream]);

  const closePc = useCallback((peerId) => {
    const pc = peersRef.current.get(peerId);
    if (!pc) return;
    pc.ontrack = null;
    pc.onicecandidate = null;
    pc.onconnectionstatechange = null;
    pc.close();
    peersRef.current.delete(peerId);
  }, []);

  const removePeer = useCallback(
    (peerId) => {
      closePc(peerId);
      pendingIceRef.current.delete(peerId);
      setRemoteStreams((prev) => {
        if (!(peerId in prev)) return prev;
        const next = { ...prev };
        delete next[peerId];
        return next;
      });
      setCallActive(peersRef.current.size > 0);
    },
    [closePc]
  );

  const closeAll = useCallback(() => {
    [...peersRef.current.keys()].forEach(closePc);
    pendingIceRef.current.clear();
    screenRef.current?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    screenRef.current = null;
    setScreenStream(null);
    setRemoteStreams({});
    setCallActive(false);
  }, [closePc]);

  const createPeer = useCallback(
    (peerId) => {
      closePc(peerId); // keep queued ICE for this peer (it may have arrived early)
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

      const stream = localStreamRef.current;
      stream?.getTracks().forEach((track) => pc.addTrack(track, stream));
      if (screenRef.current) {
        // a peer joining while we share gets the screen instead of the camera
        const sender = pc.getSenders().find((x) => x.track?.kind === "video");
        sender?.replaceTrack(screenRef.current.getVideoTracks()[0]).catch(() => {});
      }

      pc.ontrack = (event) => {
        const incoming = event.streams?.[0];
        if (incoming) {
          setRemoteStreams((prev) => ({ ...prev, [peerId]: incoming }));
          setCallActive(true);
        }
      };
      pc.onicecandidate = (event) => {
        if (event.candidate && roomIdRef.current) {
          socket.emit("video-ice-candidate", {
            roomId: roomIdRef.current,
            candidate: event.candidate,
            ...(peerId !== DEFAULT_PEER ? { to: peerId } : {}),
          });
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") removePeer(peerId);
      };

      peersRef.current.set(peerId, pc);
      return pc;
    },
    [closePc, removePeer]
  );

  const flushIce = useCallback(async (peerId, pc) => {
    const queue = pendingIceRef.current.get(peerId) || [];
    pendingIceRef.current.delete(peerId);
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.error("Error adding queued ICE candidate:", err);
      }
    }
  }, []);

  const startCall = useCallback(async () => {
    if (!localStreamRef.current || !roomIdRef.current) {
      console.warn("Camera is not ready or room is unavailable.");
      return;
    }
    try {
      const pc = createPeer(DEFAULT_PEER);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit("video-offer", {
        roomId: roomIdRef.current,
        offer: pc.localDescription,
      });
      setCallActive(true);
    } catch (err) {
      console.error("Unable to start video call:", err);
    }
  }, [createPeer]);

  const handleOffer = useCallback(
    async (data) => {
      try {
        const peerId = data.from ?? DEFAULT_PEER;
        const pc = createPeer(peerId);
        await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
        await flushIce(peerId, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (!roomIdRef.current) return;
        socket.emit("video-answer", {
          roomId: roomIdRef.current,
          answer: pc.localDescription,
          ...(peerId !== DEFAULT_PEER ? { to: peerId } : {}),
        });
        setCallActive(true);
      } catch (err) {
        console.error("Error handling video offer:", err);
      }
    },
    [createPeer, flushIce]
  );

  const handleAnswer = useCallback(
    async (data) => {
      try {
        const peerId = data.from ?? DEFAULT_PEER;
        const pc = peersRef.current.get(peerId) ?? peersRef.current.get(DEFAULT_PEER);
        if (!pc || pc.signalingState !== "have-local-offer") return;
        await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
        await flushIce(peerId, pc);
        setCallActive(true);
      } catch (err) {
        console.error("Error handling video answer:", err);
      }
    },
    [flushIce]
  );

  const handleIce = useCallback(async (data) => {
    if (!data?.candidate) return;
    const peerId = data.from ?? DEFAULT_PEER;
    const pc = peersRef.current.get(peerId);
    // Candidates that arrive before the remote description are queued, not dropped.
    if (!pc || !pc.remoteDescription) {
      const queue = pendingIceRef.current.get(peerId) || [];
      pendingIceRef.current.set(peerId, [...queue, data.candidate]);
      return;
    }
    try {
      await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
    } catch (err) {
      console.error("Error adding ICE candidate:", err);
    }
  }, []);

  const handleHangup = useCallback(
    (data) => removePeer(data?.from ?? DEFAULT_PEER),
    [removePeer]
  );

  const endCall = useCallback(() => {
    if (roomIdRef.current && socket.connected) {
      socket.emit("video-hangup", { roomId: roomIdRef.current });
    }
    closeAll();
  }, [closeAll]);

  /* Screen sharing swaps the outgoing video track; no renegotiation or signaling change needed. */
  const replaceVideoTrack = useCallback(async (track) => {
    for (const pc of peersRef.current.values()) {
      const sender = pc.getSenders().find((x) => x.track?.kind === "video");
      if (sender) await sender.replaceTrack(track).catch(() => {});
    }
  }, []);

  const stopShare = useCallback(async () => {
    const shared = screenRef.current;
    if (!shared) return;
    screenRef.current = null;
    shared.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    setScreenStream(null);
    await replaceVideoTrack(localStreamRef.current?.getVideoTracks()[0] ?? null);
  }, [replaceVideoTrack]);

  const startShare = useCallback(async () => {
    if (screenRef.current) return;
    try {
      const shared = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = shared.getVideoTracks()[0];
      track.onended = () => stopShare();
      screenRef.current = shared;
      setScreenStream(shared);
      await replaceVideoTrack(track);
    } catch (err) {
      console.error("Unable to share screen:", err);
    }
  }, [replaceVideoTrack, stopShare]);

  // Cleanup on unmount
  useEffect(() => closeAll, [closeAll]);

  return {
    remoteStreams,
    callActive,
    screenStream,
    canShareScreen:
      typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia,
    startShare,
    stopShare,
    startCall,
    endCall,
    handleOffer,
    handleAnswer,
    handleIce,
    handleHangup,
  };
}

/* ========================================================================== */
/* 4c. Hook: multi-file system (+ sync operations)                            */
/* ========================================================================== */

const FILES_KEY = "pc-files-";

function initFs(inviteCode) {
  try {
    const saved = JSON.parse(readStorage(FILES_KEY + inviteCode) || "null");
    if (saved?.files && Object.keys(saved.files).length) return saved;
  } catch {
    /* ignore corrupt data */
  }
  const main = {
    id: MAIN_ID,
    path: "main.py",
    content: INITIAL_CODE,
    savedContent: INITIAL_CODE,
    updatedAt: 0,
  };
  return { files: { [MAIN_ID]: main }, folders: [], openIds: [MAIN_ID], activeId: MAIN_ID };
}

const mergeFolders = (current, extra) => [...new Set([...current, ...extra])];
const underPath = (path, root) => path === root || path.startsWith(root + "/");

function fsReducer(state, action) {
  switch (action.type) {
    case "create": {
      const { file } = action;
      const taken = Object.values(state.files).some((f) => f.path === file.path);
      if (taken || state.files[file.id]) return state;
      return {
        ...state,
        files: { ...state.files, [file.id]: { ...file, savedContent: file.content } },
        folders: mergeFolders(state.folders, ancestorsOf(file.path)),
        openIds: action.open ? [...state.openIds, file.id] : state.openIds,
        activeId: action.open ? file.id : state.activeId,
      };
    }
    case "folder":
      return {
        ...state,
        folders: mergeFolders(state.folders, [...ancestorsOf(action.path), action.path]),
      };
    case "update": {
      const file = state.files[action.id];
      if (!file) return state;
      if (action.remote && file.updatedAt > action.updatedAt) return state; // last write wins
      if (file.content === action.content) return state;
      return {
        ...state,
        files: {
          ...state.files,
          [file.id]: {
            ...file,
            content: action.content,
            updatedAt: action.updatedAt,
            // remote content reflects another member's live state, so it is not "unsaved" here
            savedContent: action.remote ? action.content : file.savedContent,
          },
        },
      };
    }
    case "rename": {
      const { from, to } = action;
      if (!to || underPath(to, from)) return state;
      const moved = (p) => (underPath(p, from) ? to + p.slice(from.length) : p);
      const movingIds = Object.values(state.files).filter((f) => underPath(f.path, from)).map((f) => f.id);
      const clash = Object.values(state.files).some(
        (f) => !movingIds.includes(f.id) && movingIds.some((id) => moved(state.files[id].path) === f.path)
      );
      if (clash) return state;
      const files = Object.fromEntries(
        Object.entries(state.files).map(([id, f]) => [id, { ...f, path: moved(f.path) }])
      );
      const folders = mergeFolders(
        state.folders.map(moved),
        Object.values(files).flatMap((f) => ancestorsOf(f.path))
      );
      return { ...state, files, folders };
    }
    case "delete": {
      const files = Object.fromEntries(
        Object.entries(state.files).filter(([, f]) => !underPath(f.path, action.path))
      );
      const openIds = state.openIds.filter((id) => files[id]);
      return {
        ...state,
        files,
        folders: state.folders.filter((p) => !underPath(p, action.path)),
        openIds,
        activeId: files[state.activeId] ? state.activeId : openIds[openIds.length - 1] ?? null,
      };
    }
    case "save": {
      const file = state.files[action.id];
      if (!file) return state;
      return {
        ...state,
        files: { ...state.files, [file.id]: { ...file, savedContent: file.content } },
      };
    }
    case "open":
      return {
        ...state,
        openIds: state.openIds.includes(action.id) ? state.openIds : [...state.openIds, action.id],
        activeId: action.id,
      };
    case "close-tab": {
      const openIds = state.openIds.filter((id) => id !== action.id);
      let activeId = state.activeId;
      if (activeId === action.id) {
        const idx = state.openIds.indexOf(action.id);
        activeId = openIds[Math.min(idx, openIds.length - 1)] ?? null;
      }
      return { ...state, openIds, activeId };
    }
    case "merge": {
      let next = state;
      for (const f of action.files || []) {
        const existing = next.files[f.id];
        if (existing) {
          next = fsReducer(next, { type: "update", id: f.id, content: f.content, updatedAt: f.updatedAt, remote: true });
        } else {
          next = fsReducer(next, { type: "create", file: f, open: false });
        }
      }
      return { ...next, folders: mergeFolders(next.folders, action.folders || []) };
    }
    case "remote-op": {
      const { op } = action;
      if (op.type === "create") return fsReducer(state, { type: "create", file: op.file, open: false });
      if (op.type === "update") return fsReducer(state, { ...op, remote: true });
      if (op.type === "folder" || op.type === "rename" || op.type === "delete")
        return fsReducer(state, op);
      return state;
    }
    default:
      return state;
  }
}

function useFileSystem({ inviteCode, roomId }) {
  const [state, dispatch] = useReducer(fsReducer, inviteCode, initFs);
  const stateRef = useRef(state);
  const roomIdRef = useRef(roomId);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    roomIdRef.current = roomId;
  }, [roomId]);

  // Local persistence so a refresh never loses files.
  useEffect(() => {
    const t = setTimeout(() => writeStorage(FILES_KEY + inviteCode, JSON.stringify(state)), 300);
    return () => clearTimeout(t);
  }, [state, inviteCode]);

  const emit = useCallback((op) => {
    if (socket.connected && roomIdRef.current) {
      socket.emit("file-op", { roomId: roomIdRef.current, op });
    }
  }, []);

  const exists = (path) =>
    Object.values(stateRef.current.files).some((f) => f.path === path) ||
    stateRef.current.folders.includes(path);

  const createFile = useCallback(
    (rawPath) => {
      const path = normPath(rawPath);
      if (!path || exists(path)) return false;
      const file = { id: makeId(), path, content: "", updatedAt: Date.now() };
      dispatch({ type: "create", file, open: true });
      emit({ type: "create", file });
      return true;
    },
    [emit]
  );

  const createFolder = useCallback(
    (rawPath) => {
      const path = normPath(rawPath);
      if (!path || exists(path)) return false;
      dispatch({ type: "folder", path });
      emit({ type: "folder", path });
      return true;
    },
    [emit]
  );

  const rename = useCallback(
    (from, rawTo) => {
      const to = normPath(rawTo);
      if (!to || to === from || exists(to)) return false;
      dispatch({ type: "rename", from, to });
      emit({ type: "rename", from, to });
      return true;
    },
    [emit]
  );

  const remove = useCallback(
    (path) => {
      dispatch({ type: "delete", path });
      emit({ type: "delete", path });
    },
    [emit]
  );

  const updateContent = useCallback(
    (id, content) => {
      const updatedAt = Date.now();
      dispatch({ type: "update", id, content, updatedAt });
      emit({ type: "update", id, content, updatedAt });
      // legacy single-file events keep working for the default file
      if (id === MAIN_ID && socket.connected && roomIdRef.current) {
        socket.emit("code-change", { roomId: roomIdRef.current, code: content });
      }
    },
    [emit]
  );

  const applyLegacyCode = useCallback(
    (code) =>
      dispatch({ type: "update", id: MAIN_ID, content: code, updatedAt: Date.now(), remote: true }),
    []
  );
  const applyRemoteOp = useCallback((op) => op && dispatch({ type: "remote-op", op }), []);
  const mergeRemoteState = useCallback(
    (data) => dispatch({ type: "merge", files: data?.files, folders: data?.folders }),
    []
  );
  const shareState = useCallback(() => {
    if (!socket.connected || !roomIdRef.current) return;
    const { files, folders } = stateRef.current;
    socket.emit("files-state", {
      roomId: roomIdRef.current,
      files: Object.values(files).map(({ savedContent, ...f }) => f),
      folders,
    });
  }, []);

  return {
    state,
    dispatch,
    createFile,
    createFolder,
    rename,
    remove,
    updateContent,
    applyLegacyCode,
    applyRemoteOp,
    mergeRemoteState,
    shareState,
  };
}

/* ========================================================================== */
/* 5. UI primitives                                                           */
/* ========================================================================== */

function IconBtn({ children, className = "", active = false, ...props }) {
  return (
    <button
      type="button"
      {...props}
      className={`pc-btn pc-hv grid h-7 w-7 shrink-0 place-items-center rounded-md transition-colors ${
        active ? "pc-acsoft" : "pc-mu"
      } ${className}`}
    >
      {children}
    </button>
  );
}

function Dropdown({ trigger, children, title }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (menuRef.current?.contains(e.target) || triggerRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = () => {
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setPos({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) });
    }
    setOpen((o) => !o);
  };

  return (
    <>
      <span ref={triggerRef} className="inline-flex" title={title} onClick={toggle}>
        {trigger}
      </span>
      {open && (
        <div
          ref={menuRef}
          style={{ position: "fixed", top: pos.top, right: pos.right }}
          className="pc-s1 pc-bd pc-tx pc-shadow z-50 min-w-52 rounded-xl border p-1.5 text-xs"
        >
          {typeof children === "function" ? children(() => setOpen(false)) : children}
        </div>
      )}
    </>
  );
}

function MenuItem({ icon: Icon, active, disabled, onClick, children }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`pc-btn pc-hv flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left ${
        active ? "pc-ac font-semibold" : ""
      }`}
    >
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
      <span className="flex-1">{children}</span>
      {active && <Check className="h-3.5 w-3.5" />}
    </button>
  );
}

const MenuLabel = ({ children }) => (
  <p className="pc-mu px-2.5 pb-1 pt-2 text-[10px] font-semibold">{children}</p>
);
const MenuDivider = () => <div className="pc-bd my-1 border-t" />;

function PanelFrame({ id, column, maximized, headerExtra, layout, children }) {
  const meta = PANEL_META[id];
  const Icon = meta.icon;
  const [hover, setHover] = useState(null);
  const isSelf = layout.dragging === id;
  const canDrop = !!layout.dragging && !isSelf && !maximized;

  const half = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientY < rect.top + rect.height / 2 ? "before" : "after";
  };

  return (
    <section
      className={`pc-s1 pc-bd relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border ${
        isSelf ? "opacity-50" : ""
      }`}
    >
      <header
        draggable={!maximized}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", id);
          layout.beginDrag(id);
        }}
        onDragEnd={layout.endDrag}
        title={maximized ? undefined : "Drag to move this panel"}
        className={`pc-bd flex h-10 shrink-0 items-center gap-1 border-b pl-2 pr-1.5 ${
          maximized ? "" : "cursor-grab active:cursor-grabbing"
        }`}
      >
        {!maximized && <GripVertical className="pc-mu h-4 w-4 shrink-0" aria-hidden />}
        <Icon className="pc-mu h-4 w-4 shrink-0" />
        <h2 className="pc-tx flex-1 truncate text-xs font-semibold">{meta.title}</h2>
        {headerExtra}
        <Dropdown
          title="Move panel"
          trigger={
            <IconBtn aria-label={`Panel options for ${meta.title}`}>
              <MoreHorizontal className="h-4 w-4" />
            </IconBtn>
          }
        >
          {(close) => (
            <>
              <MenuLabel>Move to column</MenuLabel>
              {COLUMNS.map((c) => (
                <MenuItem
                  key={c}
                  active={column === c}
                  onClick={() => {
                    layout.movePanel(id, c);
                    close();
                  }}
                >
                  {COLUMN_LABEL[c]}
                </MenuItem>
              ))}
              <MenuDivider />
              <MenuItem icon={ArrowUp} onClick={() => layout.moveStep(id, -1)}>
                Move up
              </MenuItem>
              <MenuItem icon={ArrowDown} onClick={() => layout.moveStep(id, 1)}>
                Move down
              </MenuItem>
            </>
          )}
        </Dropdown>
        <IconBtn onClick={() => layout.minimizePanel(id)} title="Minimize" aria-label="Minimize panel">
          <Minus className="h-4 w-4" />
        </IconBtn>
        <IconBtn
          onClick={() => layout.toggleMaximize(id)}
          title={maximized ? "Restore" : "Maximize"}
          aria-label={maximized ? "Restore panel" : "Maximize panel"}
        >
          {maximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </IconBtn>
        <IconBtn onClick={() => layout.closePanel(id)} title="Close" aria-label="Close panel">
          <X className="h-4 w-4" />
        </IconBtn>
      </header>

      <div className="flex min-h-0 flex-1 flex-col">{children}</div>

      {/* While another panel is dragged, this overlay turns the panel into a drop target:
          top half = place before, bottom half = place after. */}
      {canDrop && (
        <div
          className="absolute inset-0 z-30"
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setHover(half(e));
          }}
          onDragLeave={() => setHover(null)}
          onDrop={(e) => {
            e.preventDefault();
            layout.drop(column, id, half(e) === "after");
            setHover(null);
          }}
        >
          <div
            className={`pointer-events-none absolute inset-x-0 top-0 h-1/2 ${
              hover === "before" ? "pc-drop-before" : ""
            }`}
          />
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-1/2 ${
              hover === "after" ? "pc-drop-after" : ""
            }`}
          />
        </div>
      )}
    </section>
  );
}

function MiniBar({ id, layout, badge = 0 }) {
  const meta = PANEL_META[id];
  const Icon = meta.icon;
  return (
    <div className="pc-s1 pc-bd flex h-9 shrink-0 items-center gap-2 rounded-xl border pl-3 pr-1.5">
      <Icon className="pc-mu h-4 w-4" />
      <span className="pc-tx flex-1 truncate text-xs font-medium">{meta.title}</span>
      {badge > 0 && <span className="pc-acbg rounded-full px-1.5 text-[10px]">{badge}</span>}
      <IconBtn onClick={() => layout.restorePanel(id)} title="Restore" aria-label="Restore panel">
        <ChevronDown className="h-4 w-4 rotate-180" />
      </IconBtn>
      <IconBtn onClick={() => layout.closePanel(id)} title="Close" aria-label="Close panel">
        <X className="h-4 w-4" />
      </IconBtn>
    </div>
  );
}

function Avatar({ name, online, size = "md" }) {
  const sizeClass = size === "sm" ? "h-8 w-8 text-[10px]" : "h-9 w-9 text-xs";
  return (
    <div className="relative shrink-0">
      <div className={`${sizeClass} pc-acsoft grid place-items-center rounded-xl font-semibold`}>
        {getInitials(name)}
      </div>
      {typeof online === "boolean" && (
        <span
          className={`pc-s1 absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 pc-bd ${
            online ? "pc-okdot" : "pc-hv"
          }`}
          style={online ? undefined : { background: "var(--pc-mu)" }}
        />
      )}
    </div>
  );
}

/* ========================================================================== */
/* 6a. Panel: Explorer                                                        */
/* ========================================================================== */

function buildTree(files, folders) {
  const root = { children: {} };
  const ensure = (path) => {
    let node = root;
    path.split("/").forEach((part, i, arr) => {
      const p = arr.slice(0, i + 1).join("/");
      node.children[part] ??= { name: part, path: p, type: "folder", children: {} };
      node = node.children[part];
    });
    return node;
  };
  folders.forEach(ensure);
  files.forEach((f) => {
    const parts = f.path.split("/");
    const name = parts.pop();
    const parent = parts.length ? ensure(parts.join("/")) : root;
    parent.children[name] = { name, path: f.path, type: "file", id: f.id };
  });
  return root;
}

function NameInput({ defaultValue = "", placeholder, depth, onSubmit, onCancel }) {
  const [value, setValue] = useState(defaultValue);
  return (
    <div style={{ paddingLeft: 8 + depth * 14 }} className="py-0.5 pr-2">
      <input
        autoFocus
        value={value}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") onSubmit(value);
          if (e.key === "Escape") onCancel();
        }}
        onBlur={onCancel}
        className="pc-input h-7 w-full rounded-md px-2 text-xs"
      />
    </div>
  );
}

function ExplorerPanel({ fs, onOpened }) {
  const { state } = fs;
  const [expanded, setExpanded] = useState(() => new Set());
  const [selected, setSelected] = useState("");
  const [creating, setCreating] = useState(null); // { kind, parent }
  const [renaming, setRenaming] = useState(null);
  const [notice, setNotice] = useState("");

  const files = Object.values(state.files);
  const tree = useMemo(() => buildTree(files, state.folders), [files, state.folders]);

  const flash = (text) => {
    setNotice(text);
    setTimeout(() => setNotice(""), 2500);
  };

  const startCreate = (kind) => {
    if (selected) setExpanded((s) => new Set(s).add(selected));
    setCreating({ kind, parent: selected });
  };

  const submitCreate = (value) => {
    const path = normPath(creating.parent ? `${creating.parent}/${value}` : value);
    const ok = creating.kind === "file" ? fs.createFile(path) : fs.createFolder(path);
    if (!ok) flash("That name is empty or already exists.");
    setCreating(null);
  };

  const submitRename = (node, value) => {
    const to = normPath(parentOf(node.path) ? `${parentOf(node.path)}/${value}` : value);
    if (to !== node.path && !fs.rename(node.path, to)) flash("Could not rename: name is empty or already used.");
    setRenaming(null);
  };

  const remove = (node) => {
    const label = node.type === "folder" ? `folder "${node.name}" and everything in it` : `"${node.name}"`;
    if (window.confirm(`Delete ${label}? This is shared with the room.`)) fs.remove(node.path);
  };

  const sortNodes = (nodes) =>
    nodes.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "folder" ? -1 : 1));

  const renderNodes = (node, depth) =>
    sortNodes(Object.values(node.children)).map((child) => {
      const isFolder = child.type === "folder";
      const isOpen = expanded.has(child.path);
      const isActive = !isFolder && child.id === state.activeId;
      const isRenaming = renaming === child.path;
      return (
        <div key={child.path}>
          {isRenaming ? (
            <NameInput
              defaultValue={child.name}
              depth={depth}
              onSubmit={(v) => submitRename(child, v)}
              onCancel={() => setRenaming(null)}
            />
          ) : (
            <div
              role="button"
              tabIndex={0}
              onClick={() => {
                if (isFolder) {
                  setSelected(child.path);
                  setExpanded((s) => {
                    const n = new Set(s);
                    n.has(child.path) ? n.delete(child.path) : n.add(child.path);
                    return n;
                  });
                } else {
                  setSelected(parentOf(child.path));
                  fs.dispatch({ type: "open", id: child.id });
                  onOpened?.();
                }
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.click()}
              style={{ paddingLeft: 8 + depth * 14 }}
              className={`group flex h-7 cursor-pointer items-center gap-1.5 rounded-md pr-1 text-xs ${
                isActive ? "pc-acsoft" : "pc-hv pc-tx"
              } ${isFolder && selected === child.path ? "font-semibold" : ""}`}
            >
              {isFolder ? (
                <>
                  {isOpen ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
                  {isOpen ? <FolderOpen className="pc-ac h-3.5 w-3.5 shrink-0" /> : <Folder className="pc-ac h-3.5 w-3.5 shrink-0" />}
                </>
              ) : (
                <FileIcon className="pc-mu ml-4 h-3.5 w-3.5 shrink-0" />
              )}
              <span className="flex-1 truncate">{child.name}</span>
              {!isFolder && state.files[child.id].content !== state.files[child.id].savedContent && (
                <span className="pc-ac text-lg leading-none" title="Unsaved changes">•</span>
              )}
              <span className="hidden items-center group-hover:flex">
                <IconBtn
                  className="h-6 w-6"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenaming(child.path);
                  }}
                  aria-label={`Rename ${child.name}`}
                >
                  <Pencil className="h-3 w-3" />
                </IconBtn>
                <IconBtn
                  className="h-6 w-6"
                  onClick={(e) => {
                    e.stopPropagation();
                    remove(child);
                  }}
                  aria-label={`Delete ${child.name}`}
                >
                  <Trash2 className="h-3 w-3" />
                </IconBtn>
              </span>
            </div>
          )}
          {isFolder && isOpen && (
            <>
              {renderNodes(child, depth + 1)}
              {creating?.parent === child.path && (
                <NameInput
                  depth={depth + 1}
                  placeholder={creating.kind === "file" ? "filename.ext" : "folder name"}
                  onSubmit={submitCreate}
                  onCancel={() => setCreating(null)}
                />
              )}
            </>
          )}
        </div>
      );
    });

  return (
    <>
      <div className="pc-bd flex h-9 shrink-0 items-center justify-between border-b px-3">
        <span className="pc-mu truncate text-[11px]">{selected ? `/${selected}` : "Project root"}</span>
        <div className="flex items-center">
          <IconBtn onClick={() => startCreate("file")} title="New file" aria-label="New file">
            <FilePlus className="h-4 w-4" />
          </IconBtn>
          <IconBtn onClick={() => startCreate("folder")} title="New folder" aria-label="New folder">
            <FolderPlus className="h-4 w-4" />
          </IconBtn>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2" onClick={(e) => e.target === e.currentTarget && setSelected("")}>
        {renderNodes(tree, 0)}
        {creating && !creating.parent && (
          <NameInput
            depth={0}
            placeholder={creating.kind === "file" ? "filename.ext" : "folder name"}
            onSubmit={submitCreate}
            onCancel={() => setCreating(null)}
          />
        )}
        {files.length === 0 && state.folders.length === 0 && (
          <p className="pc-mu px-2 py-4 text-xs">No files yet. Use the buttons above to create one.</p>
        )}
      </div>
      {notice && <p className="pc-danger pc-bd border-t px-3 py-2 text-[11px]">{notice}</p>}
    </>
  );
}

/* ========================================================================== */
/* 6b. Panel: Editor (tabs + Monaco) and Output                               */
/* ========================================================================== */

function EditorPanel({ fs, theme, allowEditing, onRun, allowRunCode, isRunning, copyText }) {
  const { state } = fs;
  const active = state.files[state.activeId];
  const isDirty = (f) => f.content !== f.savedContent;
  const [fontSize, setFontSize] = useState(() => Number(readStorage("pc-font-size")) || 14);
  useEffect(() => writeStorage("pc-font-size", String(fontSize)), [fontSize]);

  const saveActive = useCallback(() => {
    if (state.activeId) fs.dispatch({ type: "save", id: state.activeId });
  }, [state.activeId, fs]);
  const saveRef = useRef(saveActive);
  saveRef.current = saveActive;

  const closeTab = (file) => {
    if (isDirty(file) && !window.confirm(`"${baseName(file.path)}" has unsaved changes. Close the tab anyway? The content is kept in the project.`))
      return;
    fs.dispatch({ type: "close-tab", id: file.id });
  };

  const download = () => {
    if (!active) return;
    const blob = new Blob([active.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = baseName(active.path);
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <div className="pc-bd pc-s2 flex h-10 shrink-0 items-stretch border-b">
        <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
          {state.openIds.map((id) => {
            const file = state.files[id];
            if (!file) return null;
            const isActive = id === state.activeId;
            return (
              <div
                key={id}
                role="tab"
                aria-selected={isActive}
                tabIndex={0}
                onClick={() => fs.dispatch({ type: "open", id })}
                onKeyDown={(e) => e.key === "Enter" && fs.dispatch({ type: "open", id })}
                className={`pc-bd group flex shrink-0 cursor-pointer items-center gap-2 border-r px-3 text-xs ${
                  isActive ? "pc-s1 pc-tx font-semibold" : "pc-mu pc-hv"
                }`}
                style={isActive ? { boxShadow: "inset 0 -2px 0 var(--pc-ac)" } : undefined}
                title={file.path}
              >
                <span className="max-w-32 truncate sm:max-w-40">{baseName(file.path)}</span>
                {isDirty(file) ? (
                  <span className="pc-ac text-lg leading-none" title="Unsaved changes">•</span>
                ) : null}
                <button
                  type="button"
                  aria-label={`Close ${baseName(file.path)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(file);
                  }}
                  className="pc-hv pc-mu grid h-5 w-5 place-items-center rounded"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-1 px-2">
          <span className="hidden items-center gap-1 sm:flex">
            <IconBtn onClick={() => setFontSize((n) => Math.max(10, n - 1))} title="Smaller text" aria-label="Decrease font size">
              <span className="text-[11px] font-semibold">A-</span>
            </IconBtn>
            <IconBtn onClick={() => setFontSize((n) => Math.min(26, n + 1))} title="Larger text" aria-label="Increase font size">
              <span className="text-[11px] font-semibold">A+</span>
            </IconBtn>
            <IconBtn onClick={() => active && copyText(active.content)} disabled={!active} title="Copy code" aria-label="Copy code">
              <Copy className="h-3.5 w-3.5" />
            </IconBtn>
            <IconBtn onClick={download} disabled={!active} title="Download file" aria-label="Download file">
              <Download className="h-3.5 w-3.5" />
            </IconBtn>
          </span>
          <IconBtn onClick={saveActive} disabled={!active} title="Save (Ctrl/Cmd+S)" aria-label="Save file">
            <Save className="h-3.5 w-3.5" />
          </IconBtn>
          <button
            type="button"
            onClick={onRun}
            disabled={!allowRunCode || isRunning || !active}
            className="pc-btn pc-acbg ml-1 flex h-7 items-center gap-1.5 rounded-md px-3 text-xs font-medium"
          >
            <Play className="h-3.5 w-3.5" />
            Run
          </button>
        </div>
      </div>

      <div className="pc-s2 min-h-0 flex-1">
        {active ? (
          <Editor
            height="100%"
            path={active.path}
            language={languageFor(active.path)}
            theme={theme === "dark" ? "vs-dark" : "vs"}
            value={active.content}
            keepCurrentModel
            onChange={(value) => fs.updateContent(active.id, value ?? "")}
            onMount={(editor, monaco) =>
              editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current?.())
            }
            options={{
              minimap: { enabled: false },
              fontSize,
              lineHeight: Math.round(fontSize * 1.65),
              fontFamily: "JetBrains Mono, Consolas, monospace",
              wordWrap: "on",
              lineNumbersMinChars: 3,
              scrollBeyondLastLine: false,
              automaticLayout: true,
              padding: { top: 16, bottom: 16 },
              readOnly: !allowEditing,
              smoothScrolling: true,
              cursorBlinking: "smooth",
            }}
          />
        ) : (
          <div className="grid h-full place-items-center p-6 text-center">
            <div>
              <Code2 className="pc-mu mx-auto mb-3 h-8 w-8" />
              <p className="pc-tx text-sm font-medium">No file open</p>
              <p className="pc-mu mt-1 text-xs">Open a file from the Explorer or create a new one.</p>
            </div>
          </div>
        )}
      </div>

      <div className="pc-bd pc-mu flex h-7 shrink-0 items-center justify-between gap-2 border-t px-3 text-[11px]">
        <span>{allowEditing ? "Editing enabled" : "Read only"}</span>
        <span className="truncate">
          {active ? `${languageFor(active.path)} · ${active.path}` : "No file"} · UTF-8
        </span>
      </div>
    </>
  );
}

function OutputPanel({ output, setOutput }) {
  return (
    <>
      <div className="pc-bd flex h-8 shrink-0 items-center justify-end border-b px-3">
        <button
          type="button"
          onClick={() => setOutput("Your program output will appear here.")}
          className="pc-mu pc-tx text-[11px] hover:underline"
        >
          Clear
        </button>
      </div>
      <pre className="pc-mu min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-6">{output}</pre>
    </>
  );
}

/* ========================================================================== */
/* 6c. Panel: Video (dynamic grid with real WebRTC streams)                   */
/* ========================================================================== */

function useStreamRef(stream) {
  return useCallback(
    (node) => {
      if (node && node.srcObject !== stream) node.srcObject = stream;
    },
    [stream]
  );
}

function useSpeaking(stream, enabled = true) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    if (!stream || !enabled || !stream.getAudioTracks().length) {
      setSpeaking(false);
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    let ctx;
    try {
      ctx = new Ctx();
    } catch {
      return;
    }
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const buffer = new Uint8Array(analyser.fftSize);
    let raf;
    let last = false;
    const tick = () => {
      analyser.getByteTimeDomainData(buffer);
      let sum = 0;
      for (const v of buffer) {
        const d = (v - 128) / 128;
        sum += d * d;
      }
      const now = Math.sqrt(sum / buffer.length) > 0.04;
      if (now !== last) {
        last = now;
        setSpeaking(now);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      source.disconnect();
      ctx.close().catch(() => {});
      setSpeaking(false);
    };
  }, [stream, enabled]);
  return speaking;
}

/* Picks the column count that gives the largest 16:9 tiles for the current panel size. */
function useBestGrid(count) {
  const ref = useRef(null);
  const [cols, setCols] = useState(1);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const compute = () => {
      const { width, height } = node.getBoundingClientRect();
      if (!width || !height) return;
      let best = 1;
      let bestSize = -1;
      for (let c = 1; c <= Math.max(1, count); c++) {
        const rows = Math.ceil(count / c);
        const size = Math.min(width / c, ((height / rows) * 16) / 9);
        if (size > bestSize) {
          bestSize = size;
          best = c;
        }
      }
      setCols(best);
    };
    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(node);
    return () => observer.disconnect();
  }, [count]);
  return { ref, cols };
}

function VideoTile({
  stream,
  audioStream,
  name,
  self = false,
  micOn = true,
  cameraOn = true,
  placeholder = false,
  sharing = false,
  pinned = false,
  onPin,
}) {
  const videoRef = useStreamRef(stream);
  const speaking = useSpeaking(audioStream ?? stream, !placeholder && (!self || micOn));
  const showAvatar = placeholder || (self && !cameraOn && !sharing);
  return (
    <div
      className={`pc-video relative h-full min-h-0 min-w-0 overflow-hidden rounded-xl transition-shadow ${
        speaking ? "pc-speaking" : ""
      }`}
    >
      {!placeholder && (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted /* remote audio is played by <AudioSink/> so it survives panel changes */
          className={`h-full w-full ${sharing ? "object-contain" : "object-cover"} ${
            showAvatar ? "invisible" : ""
          }`}
        />
      )}
      {showAvatar && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-white/10 text-lg font-semibold">
            {getInitials(name)}
          </div>
          <span className="text-xs opacity-70">{placeholder ? "Waiting for participant" : "Camera is off"}</span>
        </div>
      )}
      {!placeholder && (
        <div className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-md bg-black/55 px-2 py-1 text-[11px] text-white backdrop-blur">
          {self && !micOn && <MicOff className="h-3 w-3 text-red-400" />}
          {self && !cameraOn && !sharing && <VideoOff className="h-3 w-3 text-red-400" />}
          <span>{name}</span>
          {self && !sharing && <span className="opacity-70">(You)</span>}
        </div>
      )}
      {!placeholder && onPin && (
        <button
          type="button"
          onClick={onPin}
          aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`}
          title={pinned ? "Unpin" : "Pin to spotlight"}
          className="pc-tile-btn absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-md opacity-70 transition hover:opacity-100"
        >
          {pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
        </button>
      )}
    </div>
  );
}

function AudioSink({ stream }) {
  const ref = useStreamRef(stream);
  return <audio ref={ref} autoPlay className="hidden" />;
}

function VideoPanel({ media, rtc, isSocketConnected, resolveName }) {
  const [pinned, setPinned] = useState(null);
  const remotes = Object.entries(rtc.remoteStreams);
  const sharing = !!rtc.screenStream;

  const tiles = [
    {
      id: "local",
      stream: rtc.screenStream || media.stream,
      audioStream: media.stream,
      name: sharing ? "Your screen" : "You",
      self: true,
      sharing,
    },
    ...remotes.map(([id, stream], i) => ({
      id,
      stream,
      name: resolveName(id, remotes.length > 1 ? i + 1 : null),
    })),
  ];
  if (remotes.length === 0) tiles.push({ id: "waiting", name: "Participant", placeholder: true });

  const spotlight = tiles.find((t) => t.id === pinned && !t.placeholder);
  const others = spotlight ? tiles.filter((t) => t !== spotlight) : tiles;
  const { ref, cols } = useBestGrid(tiles.length);

  const renderTile = (t) => (
    <VideoTile
      key={t.id}
      stream={t.stream}
      audioStream={t.audioStream}
      name={t.name}
      self={t.self}
      sharing={t.sharing}
      placeholder={t.placeholder}
      micOn={media.isMicOn}
      cameraOn={media.isCameraOn}
      pinned={t.id === pinned}
      onPin={t.placeholder ? undefined : () => setPinned((p) => (p === t.id ? null : t.id))}
    />
  );

  const roundBtn = (on) =>
    `pc-btn grid h-9 w-9 place-items-center rounded-xl ${on ? "pc-s2 pc-tx pc-bd border" : "pc-dangersoft"}`;

  return (
    <>
      <div ref={ref} className="min-h-0 flex-1 p-2">
        {spotlight ? (
          <div className="flex h-full flex-col gap-2">
            <div className="min-h-0 flex-[3]">{renderTile(spotlight)}</div>
            <div
              className="grid min-h-0 flex-1 gap-2"
              style={{ gridAutoFlow: "column", gridAutoColumns: "minmax(96px, 1fr)" }}
            >
              {others.map(renderTile)}
            </div>
          </div>
        ) : (
          <div
            className="grid h-full gap-2"
            style={{
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              gridAutoRows: "minmax(0, 1fr)",
            }}
          >
            {tiles.map(renderTile)}
          </div>
        )}
      </div>

      <div className="pc-bd flex h-14 shrink-0 items-center justify-center gap-2 border-t px-3">
        <button
          type="button"
          onClick={media.toggleMic}
          disabled={!media.stream}
          aria-label={media.isMicOn ? "Mute microphone" : "Unmute microphone"}
          title={media.isMicOn ? "Mute microphone" : "Unmute microphone"}
          className={roundBtn(media.isMicOn)}
        >
          {media.isMicOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={media.toggleCamera}
          disabled={!media.stream}
          aria-label={media.isCameraOn ? "Turn camera off" : "Turn camera on"}
          title={media.isCameraOn ? "Turn camera off" : "Turn camera on"}
          className={roundBtn(media.isCameraOn)}
        >
          {media.isCameraOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
        </button>
        {rtc.canShareScreen && (
          <button
            type="button"
            onClick={sharing ? rtc.stopShare : rtc.startShare}
            disabled={!media.stream}
            aria-label={sharing ? "Stop sharing screen" : "Share screen"}
            title={sharing ? "Stop sharing screen" : "Share screen"}
            className={`pc-btn grid h-9 w-9 place-items-center rounded-xl ${
              sharing ? "pc-acsoft" : "pc-s2 pc-tx pc-bd border"
            }`}
          >
            <MonitorUp className="h-4 w-4" />
          </button>
        )}
        {!rtc.callActive ? (
          <button
            type="button"
            onClick={rtc.startCall}
            disabled={!media.stream || !isSocketConnected}
            className="pc-btn pc-okbg flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium"
          >
            <Phone className="h-3.5 w-3.5" />
            Start call
          </button>
        ) : (
          <button
            type="button"
            onClick={rtc.endCall}
            className="pc-btn pc-dangerbg flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium"
          >
            <PhoneOff className="h-3.5 w-3.5" />
            End call
          </button>
        )}
      </div>
      {media.mediaError && (
        <p className="pc-danger pc-bd border-t px-3 py-2 text-[11px]">{media.mediaError}</p>
      )}
    </>
  );
}

/* ========================================================================== */
/* 6d. Panel: Chat and People                                                 */
/* ========================================================================== */

function ChatPanel({ messages, chatMessage, setChatMessage, onSend, allowChat, isSocketConnected }) {
  const endRef = useRef(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  return (
    <>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {messages.length === 0 ? (
          <div className="flex h-full min-h-28 flex-col items-center justify-center text-center">
            <div className="pc-s2 pc-mu mb-2 grid h-10 w-10 place-items-center rounded-xl">
              <MessageSquare className="h-4 w-4" />
            </div>
            <p className="pc-tx text-xs font-medium">Start a conversation</p>
            <p className="pc-mu mt-1 text-[11px]">Messages from this room will appear here.</p>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="flex items-start gap-2.5">
              <Avatar name={m.sender} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-2">
                  <span className="pc-tx truncate text-[11px] font-semibold">{m.sender}</span>
                  <span className="pc-mu text-[10px]">{m.time}</span>
                </div>
                <p className="pc-s2 pc-tx break-words rounded-r-xl rounded-bl-xl px-3 py-2 text-xs leading-relaxed">
                  {m.text}
                </p>
              </div>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={onSend} className="pc-bd shrink-0 border-t p-3">
        <div className="pc-input flex items-center gap-2 rounded-xl px-2">
          <input
            type="text"
            value={chatMessage}
            onChange={(e) => setChatMessage(e.target.value)}
            placeholder={allowChat ? "Message your team..." : "Chat is disabled"}
            disabled={!allowChat}
            className="pc-tx h-10 min-w-0 flex-1 bg-transparent px-1 text-xs outline-none"
          />
          <button
            type="submit"
            disabled={!allowChat || !chatMessage.trim() || !isSocketConnected}
            aria-label="Send message"
            className="pc-btn pc-acbg grid h-8 w-8 place-items-center rounded-lg"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </div>
      </form>
    </>
  );
}

function PeoplePanel({ participants, controls }) {
  return (
    <>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
        <p className="pc-mu mb-2 px-1 text-[11px] font-semibold">
          In this room · {participants.filter((p) => p.isOnline).length} online
        </p>
        {participants.map((person) => (
          <div key={person.id} className="pc-hv flex items-center gap-2.5 rounded-xl px-2 py-2">
            <Avatar name={person.name} online={person.isOnline} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="pc-tx truncate text-xs font-medium">{person.name}</p>
                {person.isHost && <span className="pc-acsoft rounded px-1.5 py-0.5 text-[9px] font-semibold">Host</span>}
              </div>
              <p className="pc-mu mt-0.5 text-[10px]">{person.isOnline ? "Online" : "Offline"}</p>
            </div>
          </div>
        ))}
        {participants.length === 0 && <p className="pc-mu px-2 py-4 text-xs">No participants found.</p>}
      </div>

      <div className="pc-bd shrink-0 border-t p-3">
        <div className="pc-tx mb-3 flex items-center gap-2 text-xs font-semibold">
          <Settings2 className="pc-mu h-4 w-4" />
          Session controls
        </div>
        {controls.map((c) => (
          <label key={c.label} className="pc-mu mb-2 flex cursor-pointer items-center justify-between text-[11px]">
            {c.label}
            <input
              type="checkbox"
              checked={c.value}
              onChange={(e) => c.change(e.target.checked)}
              className="h-3.5 w-3.5"
              style={{ accentColor: "var(--pc-ac)" }}
            />
          </label>
        ))}
        <p className="pc-mu mt-3 text-[10px] leading-relaxed">
          These controls currently affect this page only. Server-side permission enforcement is a separate step.
        </p>
      </div>
    </>
  );
}

/* ========================================================================== */
/* 7a. Workspace renderer (columns -> resizable stacks, minimized bars)       */
/* ========================================================================== */

const normalize = (items, weightOf) => {
  const total = items.reduce((sum, i) => sum + weightOf(i), 0) || 1;
  return items.map((i) => (weightOf(i) / total) * 100);
};

/* Chat and People share one panel (tabs) to keep the workspace uncluttered. */
function ChatPeoplePanel({ chat, people, unread, onlineCount }) {
  const [tab, setTab] = useState("chat");
  const tabs = [
    ["chat", "Chat", tab === "chat" ? 0 : unread],
    ["people", `People · ${onlineCount} online`, 0],
  ];
  return (
    <>
      <div className="pc-bd flex h-9 shrink-0 items-stretch gap-2 border-b px-2">
        {tabs.map(([key, label, badge]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`flex items-center gap-1.5 px-2 text-xs ${tab === key ? "pc-ac font-semibold" : "pc-mu"}`}
            style={tab === key ? { boxShadow: "inset 0 -2px 0 var(--pc-ac)" } : undefined}
          >
            {label}
            {badge > 0 && <span className="pc-acbg rounded-full px-1.5 text-[10px]">{badge}</span>}
          </button>
        ))}
      </div>
      {tab === "chat" ? <ChatPanel {...chat} /> : <PeoplePanel {...people} />}
    </>
  );
}

/* While a panel is dragged, this dock lets the user drop it into any column. */
function DropDock({ layout, mode }) {
  const [over, setOver] = useState(null);
  const targets =
    mode === "tablet"
      ? [["center", "Main column"], ["right", "Right column"]]
      : COLUMNS.map((c) => [c, `${COLUMN_LABEL[c]} column`]);
  return (
    <div className="pc-s1 pc-bd pc-shadow fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-2xl border p-2">
      <span className="pc-mu px-2 text-[11px]">Drop in</span>
      {targets.map(([column, label]) => (
        <div
          key={column}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setOver(column);
          }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => {
            e.preventDefault();
            layout.drop(column);
            setOver(null);
          }}
          className={`rounded-xl border-2 border-dashed px-4 py-3 text-xs font-medium ${
            over === column ? "pc-acsoft" : "pc-mu"
          }`}
          style={{ borderColor: over === column ? "var(--pc-ac)" : "var(--pc-bd)" }}
        >
          {label}
        </div>
      ))}
    </div>
  );
}

function EmptyWorkspace() {
  return (
    <div className="grid h-full place-items-center text-center">
      <div>
        <LayoutGrid className="pc-mu mx-auto mb-3 h-8 w-8" />
        <p className="pc-tx text-sm font-medium">All panels are closed</p>
        <p className="pc-mu mt-1 text-xs">Reopen panels from the Layout menu above.</p>
      </div>
    </div>
  );
}

/* Phones: one panel at a time with a bottom tab bar. */
function MobileWorkspace({ layout, content, active, setActive, badges }) {
  const tabs = PANEL_ORDER.filter((id) => layout.state.visible[id]);
  if (tabs.length === 0) return <EmptyWorkspace />;
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <section className="pc-s1 pc-bd flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border">
        {content[active]}
      </section>
      <nav
        className="pc-s1 pc-bd flex shrink-0 gap-1 rounded-xl border p-1"
        style={{ paddingBottom: "calc(0.25rem + env(safe-area-inset-bottom, 0px))" }}
      >
        {tabs.map((id) => {
          const Icon = PANEL_META[id].icon;
          const on = id === active;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActive(id)}
              aria-current={on ? "page" : undefined}
              className={`relative flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 text-[10px] ${
                on ? "pc-acsoft font-semibold" : "pc-mu"
              }`}
            >
              <Icon className="h-4 w-4" />
              {PANEL_META[id].short}
              {badges[id] > 0 && (
                <span className="pc-acbg absolute right-2 top-0.5 rounded-full px-1.5 text-[9px]">
                  {badges[id]}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

function Workspace({ layout, content, headerExtras, mode, badges }) {
  const { state } = layout;

  // Tablets use two columns: the left column is stacked above the center column.
  const arrangement =
    mode === "tablet"
      ? {
          left: [],
          center: [...state.arrangement.left, ...state.arrangement.center],
          right: state.arrangement.right,
        }
      : state.arrangement;

  const frame = (id, column, maximized = false) => (
    <PanelFrame
      key={id}
      id={id}
      column={column}
      maximized={maximized}
      headerExtra={headerExtras[id]}
      layout={layout}
    >
      {content[id]}
    </PanelFrame>
  );

  if (state.maximized && state.visible[state.maximized]) {
    return <div className="h-full min-h-0">{frame(state.maximized, "center", true)}</div>;
  }

  const columns = COLUMNS.map((c) => {
    const ids = arrangement[c].filter((id) => state.visible[id]);
    return { c, open: ids.filter((id) => !state.minimized[id]), mini: ids.filter((id) => state.minimized[id]) };
  }).filter((col) => col.open.length + col.mini.length > 0);

  if (columns.length === 0) return <EmptyWorkspace />;

  const sizes = normalize(columns, (col) => COLUMN_WEIGHT[col.c]);
  const signature = columns.map((col) => `${col.c}:${col.open.join("+")}`).join("|");

  return (
    <div className="relative h-full">
      <PanelGroup
        key={`${signature}-${state.version}`}
        direction="horizontal"
        autoSaveId={`pc-h-${signature}-${state.version}`}
        className="h-full"
      >
        {columns.map((col, index) => (
          <PanelColumn
            key={col.c}
            col={col}
            index={index}
            size={sizes[index]}
            innerSizes={normalize(col.open, (id) => PANEL_META[id].weight)}
            version={state.version}
            layout={layout}
            frame={frame}
            badges={badges}
            isLast={index === columns.length - 1}
          />
        ))}
      </PanelGroup>
      {layout.dragging && <DropDock layout={layout} mode={mode} />}
    </div>
  );
}

function PanelColumn({ col, index, size, innerSizes, version, layout, frame, badges, isLast }) {
  return (
    <>
      <Panel id={`col-${col.c}`} order={index} defaultSize={size} minSize={12} className="min-w-0">
        <div className="flex h-full min-h-0 flex-col gap-1.5">
          {col.open.length > 0 && (
            <div className="min-h-0 flex-1">
              <PanelGroup
                key={`${col.open.join("+")}-${version}`}
                direction="vertical"
                autoSaveId={`pc-v-${col.c}-${col.open.join("+")}-${version}`}
              >
                {col.open.map((id, i) => (
                  <PanelRow
                    key={id}
                    id={id}
                    order={i}
                    size={innerSizes[i]}
                    isLast={i === col.open.length - 1}
                  >
                    {frame(id, col.c)}
                  </PanelRow>
                ))}
              </PanelGroup>
            </div>
          )}
          {col.mini.map((id) => (
            <MiniBar key={id} id={id} layout={layout} badge={badges[id]} />
          ))}
        </div>
      </Panel>
      {!isLast && <PanelResizeHandle className="pc-handle mx-1 w-1 cursor-col-resize" />}
    </>
  );
}

function PanelRow({ id, order, size, isLast, children }) {
  return (
    <>
      <Panel id={id} order={order} defaultSize={size} minSize={12} className="min-h-0">
        {children}
      </Panel>
      {!isLast && <PanelResizeHandle className="pc-handle my-1 h-1 cursor-row-resize" />}
    </>
  );
}

/* ========================================================================== */
/* 7b. RoomPage container                                                     */
/* ========================================================================== */

export default function RoomPage() {
  const { inviteCode } = useParams();
  const navigate = useNavigate();
  const { theme, toggle: toggleTheme } = useTheme();
  const layout = useWorkspaceLayout();
  const mode = useViewportMode(); // "mobile" | "tablet" | "desktop"
  const [mobileTab, setMobileTab] = useState("editor");
  const [seenCount, setSeenCount] = useState(0);

  /* Room state */
  const [room, setRoom] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  /* Collaboration state */
  const [messages, setMessages] = useState([]);
  const [chatMessage, setChatMessage] = useState("");
  const [onlineUserIds, setOnlineUserIds] = useState([]);
  const [onlineNotification, setOnlineNotification] = useState(null);
  const [isSocketConnected, setIsSocketConnected] = useState(socket.connected);
  const [copied, setCopied] = useState(false);

  /* Output + session controls */
  const [output, setOutput] = useState("Your program output will appear here.");
  const [isRunning, setIsRunning] = useState(false);
  const [allowEditing, setAllowEditing] = useState(true);
  const [allowRunCode, setAllowRunCode] = useState(true);
  const [allowChat, setAllowChat] = useState(true);

  /* Feature hooks (live above the panels so layout changes never drop state) */
  const media = useLocalMedia();
  const rtc = useWebRTC({ roomId: room?.id, localStream: media.stream });
  const fs = useFileSystem({ inviteCode, roomId: room?.id });

  /* ---------------------------- Load room -------------------------------- */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!inviteCode) {
        setError("Room invite code is missing.");
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      setError("");
      try {
        const response = await getRoomByInviteCode(inviteCode);
        const data = response.data;
        if (!data.success || !data.result) throw new Error(data.message || "Unable to load this room.");
        if (!cancelled) setRoom(data.result);
      } catch (err) {
        if (!cancelled) {
          setRoom(null);
          setError(err?.response?.data?.message || err?.message || "Unable to open this room.");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inviteCode]);

  /* ---------------------------- Socket wiring ---------------------------- */
  const { handleOffer, handleAnswer, handleIce, handleHangup } = rtc;
  const { applyLegacyCode, applyRemoteOp, mergeRemoteState, shareState } = fs;

  useEffect(() => {
    if (!inviteCode) return;

    const handleConnect = () => {
      setIsSocketConnected(true);
      socket.emit("join-room", { inviteCode }, (response) => {
        if (!response?.success) console.error("Unable to join socket room:", response?.message);
      });
    };
    const handleDisconnect = () => setIsSocketConnected(false);
    const handleConnectError = (err) => {
      setIsSocketConnected(false);
      console.error("Socket connection error:", err.message);
    };
    const handleRoomPresence = (data) => setOnlineUserIds((data?.onlineUserIds || []).map(String));
    const handlePresenceUpdate = (data) => {
      if (data?.userId == null) return;
      const userId = String(data.userId);
      setOnlineUserIds((prev) =>
        data.isOnline ? (prev.includes(userId) ? prev : [...prev, userId]) : prev.filter((id) => id !== userId)
      );
      if (data.isOnline) setOnlineNotification({ userId, id: Date.now() });
    };
    const handleReceiveMessage = (message) =>
      setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, formatMessage(message)]));
    const handleCodeUpdate = (data) => {
      if (typeof data?.code === "string") applyLegacyCode(data.code);
    };
    const handleFileOp = (data) => applyRemoteOp(data?.op);
    const handleFilesRequest = () => shareState();
    const handleFilesState = (data) => mergeRemoteState(data);

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleConnectError);
    socket.on("room-presence", handleRoomPresence);
    socket.on("presence-update", handlePresenceUpdate);
    socket.on("receive-message", handleReceiveMessage);
    socket.on("code-update", handleCodeUpdate);
    socket.on("file-op", handleFileOp);
    socket.on("files-request", handleFilesRequest);
    socket.on("files-state", handleFilesState);
    socket.on("video-offer", handleOffer);
    socket.on("video-answer", handleAnswer);
    socket.on("video-ice-candidate", handleIce);
    socket.on("video-hangup", handleHangup);

    socket.connect();
    if (socket.connected) handleConnect();

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect_error", handleConnectError);
      socket.off("room-presence", handleRoomPresence);
      socket.off("presence-update", handlePresenceUpdate);
      socket.off("receive-message", handleReceiveMessage);
      socket.off("code-update", handleCodeUpdate);
      socket.off("file-op", handleFileOp);
      socket.off("files-request", handleFilesRequest);
      socket.off("files-state", handleFilesState);
      socket.off("video-offer", handleOffer);
      socket.off("video-answer", handleAnswer);
      socket.off("video-ice-candidate", handleIce);
      socket.off("video-hangup", handleHangup);
      socket.disconnect();
    };
  }, [
    inviteCode,
    handleOffer,
    handleAnswer,
    handleIce,
    handleHangup,
    applyLegacyCode,
    applyRemoteOp,
    mergeRemoteState,
    shareState,
  ]);

  /* Ask other members for the current file tree once we are connected. */
  useEffect(() => {
    if (room?.id && isSocketConnected) socket.emit("files-request", { roomId: room.id });
  }, [room?.id, isSocketConnected]);

  /* Previous chat messages */
  useEffect(() => {
    if (!room?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await getRoomMessages(room.id);
        if (!cancelled && response.data.success) {
          const list = (response.data.messages || []).map(formatMessage);
          setMessages(list);
          setSeenCount(list.length);
        }
      } catch (err) {
        console.error("Unable to load room messages:", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [room?.id]);

  useEffect(() => {
    if (!onlineNotification) return;
    const t = setTimeout(() => setOnlineNotification(null), 4000);
    return () => clearTimeout(t);
  }, [onlineNotification]);

  /* Warn before closing the tab with unsaved files. */
  const hasUnsaved = Object.values(fs.state.files).some((f) => f.content !== f.savedContent);
  useEffect(() => {
    if (!hasUnsaved) return;
    const handler = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [hasUnsaved]);

  /* ---------------------------- Derived data ----------------------------- */
  const participants = useMemo(
    () =>
      (room?.members || []).map((member) => ({
        id: member.user.id,
        name: member.user.name,
        isHost: member.role === "OWNER",
        isOnline: onlineUserIds.includes(String(member.user.id)),
      })),
    [room?.members, onlineUserIds]
  );

  const resolveName = useCallback(
    (peerId, index) => {
      const member = room?.members?.find((m) => String(m.user.id) === String(peerId));
      return member?.user.name || (index ? `Participant ${index}` : "Participant");
    },
    [room?.members]
  );

  /* ---------------------------- Actions ---------------------------------- */
  const sendMessage = (event) => {
    event.preventDefault();
    const content = chatMessage.trim();
    if (!allowChat || !content || !room?.id) return;
    if (!socket.connected) {
      console.error("Socket is not connected.");
      return;
    }
    socket.emit("send-message", { roomId: room.id, content }, (response) => {
      if (response?.success) setChatMessage("");
      else console.error("Message failed:", response?.message);
    });
  };

  const copyText = async (value) => {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch (err) {
      console.error("Clipboard access failed:", err);
      return false;
    }
  };

  const copyInvite = async () => {
    if (await copyText(room.inviteCode)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const runCode = () => {
    if (!allowRunCode || isRunning) return;
    setIsRunning(true);
    setOutput("Code execution service is not connected yet.");
    setIsRunning(false);
  };

  const leaveRoom = () => {
    rtc.endCall();
    navigate("/dashboard");
  };

  /* ---------------------------- Unread chat badge ------------------------ */
  const visibleTabs = PANEL_ORDER.filter((id) => layout.state.visible[id]);
  const mobileCurrent = visibleTabs.includes(mobileTab) ? mobileTab : visibleTabs[0];
  const chatSeen =
    mode === "mobile"
      ? mobileCurrent === "chat"
      : layout.state.visible.chat && !layout.state.minimized.chat;
  useEffect(() => {
    if (chatSeen) setSeenCount(messages.length);
  }, [chatSeen, messages.length]);
  const unread = chatSeen ? 0 : Math.max(0, messages.length - seenCount);
  const badges = { chat: unread };

  /* ---------------------------- Panel content ---------------------------- */
  const onlineCount = participants.filter((p) => p.isOnline).length;
  const content = {
    files: (
      <ExplorerPanel fs={fs} onOpened={mode === "mobile" ? () => setMobileTab("editor") : undefined} />
    ),
    editor: (
      <EditorPanel
        fs={fs}
        theme={theme}
        allowEditing={allowEditing}
        allowRunCode={allowRunCode}
        isRunning={isRunning}
        onRun={runCode}
        copyText={copyText}
      />
    ),
    output: <OutputPanel output={output} setOutput={setOutput} />,
    video: (
      <VideoPanel media={media} rtc={rtc} isSocketConnected={isSocketConnected} resolveName={resolveName} />
    ),
    chat: (
      <ChatPeoplePanel
        unread={unread}
        onlineCount={onlineCount}
        chat={{
          messages,
          chatMessage,
          setChatMessage,
          onSend: sendMessage,
          allowChat,
          isSocketConnected,
        }}
        people={{
          participants,
          controls: [
            { label: "Allow editing", value: allowEditing, change: setAllowEditing },
            { label: "Allow code run", value: allowRunCode, change: setAllowRunCode },
            { label: "Allow chat", value: allowChat, change: setAllowChat },
          ],
        }}
      />
    ),
  };

  const headerExtras = {
    video: <span className="pc-mu mr-1 text-[11px]">{rtc.callActive ? "Call active" : "Ready"}</span>,
  };

  const closedPanels = PANEL_ORDER.filter((id) => !layout.state.visible[id]);

  /* ---------------------------- Render ----------------------------------- */
  const rootClass = `pc-root ${theme === "dark" ? "pc-dark" : ""} h-[100dvh] min-h-[480px]`;

  if (isLoading) {
    return (
      <div className={`${rootClass} grid place-items-center`}>
        <style>{THEME_CSS}</style>
        <div className="text-center">
          <div
            className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2"
            style={{ borderColor: "var(--pc-bd)", borderTopColor: "var(--pc-ac)" }}
          />
          <p className="pc-mu text-sm">Preparing your workspace...</p>
        </div>
      </div>
    );
  }

  if (error || !room) {
    return (
      <div className={`${rootClass} grid place-items-center px-4 text-center`}>
        <style>{THEME_CSS}</style>
        <div className="pc-s1 pc-bd max-w-sm rounded-2xl border p-8">
          <div className="pc-dangersoft mx-auto mb-4 grid h-12 w-12 place-items-center rounded-xl">
            <Code2 className="h-6 w-6" />
          </div>
          <h1 className="pc-tx text-lg font-semibold">Room unavailable</h1>
          <p className="pc-mu mt-2 text-sm">{error || "Unable to open this room."}</p>
          <button
            type="button"
            onClick={() => navigate("/dashboard")}
            className="pc-acbg mt-6 flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to dashboard
          </button>
        </div>
      </div>
    );
  }

  return (
    <main className={`${rootClass} flex flex-col overflow-hidden`}>
      <style>{THEME_CSS}</style>

      {/* Remote audio lives here so sound continues when the video panel is closed or minimized */}
      {Object.entries(rtc.remoteStreams).map(([id, stream]) => (
        <AudioSink key={id} stream={stream} />
      ))}

      {onlineNotification && (
        <div
          role="status"
          className="pc-s1 pc-bd pc-tx pc-shadow fixed right-3 top-16 z-50 flex items-center gap-3 rounded-xl border px-4 py-3 text-sm"
        >
          <span className="pc-okdot h-2 w-2 rounded-full" />
          <span>
            {room.members?.find((m) => String(m.user.id) === onlineNotification.userId)?.user.name ||
              "A participant"}{" "}
            is online
          </span>
          <IconBtn onClick={() => setOnlineNotification(null)} aria-label="Dismiss notification">
            <X className="h-4 w-4" />
          </IconBtn>
        </div>
      )}

      <TopBar
        room={room}
        mode={mode}
        theme={theme}
        toggleTheme={toggleTheme}
        layout={layout}
        isSocketConnected={isSocketConnected}
        memberCount={participants.length}
        copied={copied}
        onCopy={copyInvite}
        onLeave={leaveRoom}
        onBack={() => navigate("/dashboard")}
      />

      {/* Closed panels can always be reopened from here */}
      {mode !== "mobile" && closedPanels.length > 0 && (
        <div className="pc-bd pc-s1 flex shrink-0 items-center gap-2 overflow-x-auto border-b px-4 py-1.5">
          <span className="pc-mu text-[11px]">Closed panels</span>
          {closedPanels.map((id) => {
            const Icon = PANEL_META[id].icon;
            return (
              <button
                key={id}
                type="button"
                onClick={() => layout.openPanel(id)}
                className="pc-bd pc-tx pc-hv flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]"
              >
                <Icon className="h-3 w-3" />
                {PANEL_META[id].title}
                {badges[id] > 0 && <span className="pc-acbg rounded-full px-1.5 text-[10px]">{badges[id]}</span>}
              </button>
            );
          })}
        </div>
      )}

      <div className="min-h-0 flex-1 p-2">
        {mode === "mobile" ? (
          <MobileWorkspace
            layout={layout}
            content={content}
            active={mobileCurrent}
            setActive={setMobileTab}
            badges={badges}
          />
        ) : (
          <Workspace
            layout={layout}
            content={content}
            headerExtras={headerExtras}
            mode={mode}
            badges={badges}
          />
        )}
      </div>
    </main>
  );
}

function LayoutMenuItems({ layout, close }) {
  const saveCurrent = () => {
    const name = window.prompt("Name this layout");
    if (name?.trim()) layout.saveCurrent(name.trim());
    close();
  };
  return (
    <>
      <MenuLabel>Layouts</MenuLabel>
      {Object.entries(PRESETS).map(([key, preset]) => (
        <MenuItem
          key={key}
          active={layout.state.preset === key}
          onClick={() => {
            layout.applyPreset(key);
            close();
          }}
        >
          {preset.label}
        </MenuItem>
      ))}
      {layout.savedLayouts.length > 0 && (
        <>
          <MenuDivider />
          <MenuLabel>My layouts</MenuLabel>
          {layout.savedLayouts.map((saved) => (
            <div key={saved.name} className="flex items-center">
              <div className="min-w-0 flex-1">
                <MenuItem
                  icon={Bookmark}
                  active={layout.state.preset === `saved:${saved.name}`}
                  onClick={() => {
                    layout.applySaved(saved.name);
                    close();
                  }}
                >
                  {saved.name}
                </MenuItem>
              </div>
              <IconBtn onClick={() => layout.deleteSaved(saved.name)} aria-label={`Delete layout ${saved.name}`}>
                <X className="h-3.5 w-3.5" />
              </IconBtn>
            </div>
          ))}
        </>
      )}
      <MenuDivider />
      <MenuLabel>Panels</MenuLabel>
      {PANEL_ORDER.map((id) => (
        <MenuItem
          key={id}
          icon={PANEL_META[id].icon}
          active={layout.state.visible[id]}
          onClick={() => layout.togglePanel(id)}
        >
          {PANEL_META[id].title}
        </MenuItem>
      ))}
      <MenuDivider />
      <MenuItem icon={Bookmark} onClick={saveCurrent}>
        Save current layout...
      </MenuItem>
      <MenuItem
        icon={RotateCcw}
        onClick={() => {
          layout.reset();
          close();
        }}
      >
        Reset layout
      </MenuItem>
    </>
  );
}

function TopBar({
  room,
  mode,
  theme,
  toggleTheme,
  layout,
  isSocketConnected,
  memberCount,
  copied,
  onCopy,
  onLeave,
  onBack,
}) {
  const desktop = mode === "desktop";
  const mobile = mode === "mobile";
  const preset = layout.state.preset;
  const presetLabel =
    PRESETS[preset]?.label || (preset.startsWith("saved:") ? preset.slice(6) : "Custom layout");

  const connection = (
    <span className="flex items-center gap-2">
      {isSocketConnected ? <Wifi className="pc-ok h-3.5 w-3.5" /> : <WifiOff className="pc-danger h-3.5 w-3.5" />}
      <span className={isSocketConnected ? "pc-ok" : "pc-danger"}>
        {isSocketConnected ? "Connected" : "Disconnected"}
      </span>
    </span>
  );

  return (
    <header className="pc-s1 pc-bd flex h-[56px] shrink-0 items-center justify-between gap-2 border-b px-2 sm:px-4">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <IconBtn onClick={onBack} aria-label="Back to dashboard" className="h-8 w-8">
          <ArrowLeft className="h-4 w-4" />
        </IconBtn>
        {!mobile && (
          <div className="pc-acsoft grid h-9 w-9 shrink-0 place-items-center rounded-xl">
            <Code2 className="h-5 w-5" />
          </div>
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="pc-tx truncate text-sm font-semibold">{room.name}</h1>
            <span className="pc-ok text-[11px] font-medium">Live</span>
          </div>
          {!mobile && (
            <p className="pc-mu truncate text-[11px]">{room.description || `Invite code: ${room.inviteCode}`}</p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <Dropdown
          trigger={
            <button
              type="button"
              aria-label="Layout"
              className="pc-s2 pc-bd pc-tx pc-hv flex h-8 items-center gap-2 rounded-lg border px-2.5 text-xs"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              {!mobile && <span className="max-w-32 truncate">{presetLabel}</span>}
              <ChevronDown className="h-3 w-3" />
            </button>
          }
        >
          {(close) => <LayoutMenuItems layout={layout} close={close} />}
        </Dropdown>

        {!mobile && (
          <div className="pc-s2 pc-bd flex h-8 items-center rounded-lg border px-3 text-xs">
            {desktop ? connection : isSocketConnected ? <Wifi className="pc-ok h-3.5 w-3.5" /> : <WifiOff className="pc-danger h-3.5 w-3.5" />}
          </div>
        )}

        {desktop && (
          <div className="pc-mu flex items-center gap-1.5 text-xs">
            <Users className="h-4 w-4" />
            {memberCount} members
          </div>
        )}

        <IconBtn
          onClick={toggleTheme}
          className="pc-bd h-8 w-8 border"
          title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          aria-label="Toggle theme"
        >
          {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </IconBtn>

        {mobile ? (
          <Dropdown
            trigger={
              <IconBtn className="pc-bd h-8 w-8 border" aria-label="More">
                <MoreHorizontal className="h-4 w-4" />
              </IconBtn>
            }
          >
            {(close) => (
              <>
                <div className="px-2.5 py-2 text-xs">{connection}</div>
                <div className="pc-mu px-2.5 pb-2 text-[11px]">{memberCount} members</div>
                <MenuDivider />
                <MenuItem
                  icon={copied ? Check : Copy}
                  onClick={() => {
                    onCopy();
                    close();
                  }}
                >
                  {copied ? "Copied" : "Copy invite code"}
                </MenuItem>
                <MenuItem icon={PhoneOff} onClick={onLeave}>
                  Leave room
                </MenuItem>
              </>
            )}
          </Dropdown>
        ) : (
          <>
            <button
              type="button"
              onClick={onCopy}
              aria-label="Copy invite code"
              className="pc-s2 pc-bd pc-tx pc-hv flex h-8 items-center gap-2 rounded-lg border px-2.5 text-xs"
            >
              {copied ? <Check className="pc-ok h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {desktop && (copied ? "Copied" : "Invite")}
            </button>
            <button
              type="button"
              onClick={onLeave}
              aria-label="Leave room"
              className="pc-dangerbg flex h-8 items-center gap-2 rounded-lg px-2.5 text-xs font-medium"
            >
              <PhoneOff className="h-3.5 w-3.5" />
              {desktop && "Leave"}
            </button>
          </>
        )}
      </div>
    </header>
  );
}