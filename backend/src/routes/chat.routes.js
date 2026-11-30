
const express = require("express");
const router = express.Router();

const { getMessages } = require("../controllers/chat.controller");
const protectRoute = require("../middleware/auth.middleware");

router.get("/:roomId/messages", protectRoute.authMiddleware, getMessages);

module.exports = router;
