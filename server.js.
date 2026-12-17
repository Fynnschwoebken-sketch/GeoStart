
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const ROOM = "GEO2026";
const MAX_PLAYERS = 20;

app.use(express.static("public"));

let players = [];
let target = null;
let roundActive = false;
let roundDuration = 120;
let roundTimer = null;

const admins = {
  admin1: process.env.ADMIN1_PASSWORD,
  admin2: process.env.ADMIN2_PASSWORD,
  admin3: process.env.ADMIN3_PASSWORD
};

function publicState() {
  return {
    players: players.map(p => ({
      id: p.id,
      name: p.name,
      lives: p.lives,
      score: p.score,
      active: p.active
    })),
    roundActive,
    roundDuration
  };
}

function broadcast() {
  io.to(ROOM).emit("gameState", publicState());
}

function distanceKm(a, b) {
  const rad = n => n * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) *
    Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

io.on("connection", socket => {
  socket.on("joinGame", name => {
    if (players.length >= MAX_PLAYERS) {
      socket.emit("errorMessage", "Die Lobby ist voll.");
      return;
    }

    const playerName = String(name || "").trim().slice(0, 20);
    if (!playerName) {
      socket.emit("errorMessage", "Bitte gib einen Namen ein.");
      return;
    }

    if (players.some(p => p.name.toLowerCase() === playerName.toLowerCase())) {
      socket.emit("errorMessage", "Dieser Name ist bereits vergeben.");
      return;
    }

    const player = {
      id: socket.id,
      name: playerName,
      lives: 6000,
      score: 0,
      active: true,
      guess: null
    };

    players.push(player);
    socket.join(ROOM);
    socket.emit("joined", { id: socket.id, room: ROOM });
    broadcast();
  });

  socket.on("adminLogin", ({ username, password }) => {
    const expected = admins[username];
    if (!expected || password !== expected) {
      socket.emit("adminLoginResult", {
        success: false,
        message: "Anmeldung fehlgeschlagen."
      });
      return;
    }

    socket.data.isAdmin = true;
    socket.join(ROOM);
    socket.emit("adminLoginResult", { success: true });
    broadcast();
  });

  socket.on("setTarget", coords => {
    if (!socket.data.isAdmin) return;

    const lat = Number(coords?.lat);
    const lng = Number(coords?.lng);

    if (!Number.isFinite(lat) || !Number.isFinite(lng) ||
        lat < -90 || lat > 90 || lng < -180 || lng > 180) return;

    target = { lat, lng };
    socket.emit("targetSaved", true);
  });

  socket.on("setDuration", seconds => {
    if (!socket.data.isAdmin) return;
    roundDuration = Math.max(15, Math.min(600, Number(seconds) || 120));
    broadcast();
  });

  socket.on("startRound", () => {
    if (!socket.data.isAdmin || !target) return;

    clearTimeout(roundTimer);
    roundActive = true;

    players.forEach(p => {
      p.guess = null;
      p.active = p.lives > 0;
    });

    const key = process.env.GOOGLE_MAPS_API_KEY || "";
    let panoramaUrl = null;

    if (key) {
      const location = `${target.lat},${target.lng}`;
      panoramaUrl =
        "https://www.google.com/maps/embed/v1/streetview" +
        `?key=${encodeURIComponent(key)}` +
        `&location=${encodeURIComponent(location)}`;
    }

    io.to(ROOM).emit("roundStarted", {
      panoramaUrl,
      duration: roundDuration
    });

    broadcast();

    roundTimer = setTimeout(endRound, roundDuration * 1000);
  });

  socket.on("submitGuess", coords => {
    if (!roundActive) return;

    const player = players.find(p => p.id === socket.id);
    if (!player || !player.active || !target) return;

    const lat = Number(coords?.lat);
    const lng = Number(coords?.lng);

    if (!Number.isFinite(lat) || !Number.isFinite(lng) ||
        lat < -90 || lat > 90 || lng < -180 || lng > 180) return;

    player.guess = { lat, lng };
    socket.emit("guessReceived");
  });

  socket.on("endRound", () => {
    if (socket.data.isAdmin) endRound();
  });

  socket.on("adjustPlayer", ({ id, lives, score }) => {
    if (!socket.data.isAdmin) return;

    const player = players.find(p => p.id === id);
    if (!player) return;

    if (Number.isFinite(Number(lives))) {
      player.lives = Math.max(0, Math.min(6000, Number(lives)));
      player.active = player.lives > 0;
    }

    if (Number.isFinite(Number(score))) {
      player.score = Math.max(0, Number(score));
    }

    broadcast();
  });

  socket.on("removePlayer", id => {
    if (!socket.data.isAdmin) return;
    const player = players.find(p => p.id === id);
    if (player) {
      io.to(id).emit("removed");
      players = players.filter(p => p.id !== id);
      broadcast();
    }
  });

  socket.on("resetGame", () => {
    if (!socket.data.isAdmin) return;
    clearTimeout(roundTimer);
    roundActive = false;
    target = null;
    players.forEach(p => {
      p.lives = 6000;
      p.score = 0;
      p.active = true;
      p.guess = null;
    });
    broadcast();
  });

  socket.on("disconnect", () => {
    players = players.filter(p => p.id !== socket.id);
    broadcast();
  });
});

function endRound() {
  if (!roundActive || !target) return;

  clearTimeout(roundTimer);
  roundActive = false;

  players.forEach(p => {
    if (!p.active) return;

    if (!p.guess) {
      p.lives = Math.max(0, p.lives - 1200);
      p.active = p.lives > 0;
      return;
    }

    const km = distanceKm(p.guess, target);
    const lifeLoss = Math.round(Math.min(6000, km * 2));
    const points = Math.max(0, Math.round(5000 - km * 10));

    p.lives = Math.max(0, p.lives - lifeLoss);
    p.score += points;
    p.active = p.lives > 0;

    io.to(p.id).emit("roundResult", {
      distanceKm: Math.round(km * 10) / 10,
      lifeLoss,
      points
    });
  });

  broadcast();
  io.to(ROOM).emit("roundEnded");
}

app.get("/health", (req, res) => {
  res.json({ status: "online", game: "GeoStart" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`GeoStart läuft auf Port ${PORT}`);
});
