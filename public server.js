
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

  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) *
    Math.cos(rad(b.lat)) *
    Math.sin(dLng / 2) ** 2;

  return 6371 * 2 *
    Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function validCoordinates(coords) {
  const lat = Number(coords?.lat);
  const lng = Number(coords?.lng);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 || lat > 90 ||
    lng < -180 || lng > 180
  ) return null;

  return { lat, lng };
}

io.on("connection", socket => {

  // SPIELER BEITRETEN
  socket.on("joinGame", data => {
    const name = String(
      typeof data === "object" && data !== null
        ? data.name || ""
        : data || ""
    ).trim().slice(0, 20);

    const room = typeof data === "object" && data !== null
      ? String(data.room || ROOM).trim()
      : ROOM;

    if (room !== ROOM) {
      return socket.emit("errorMessage", "Falscher Spielcode.");
    }

    if (!name) {
      return socket.emit("errorMessage", "Bitte Namen eingeben.");
    }

    if (socket.data.playerId) {
      return socket.emit("errorMessage", "Du bist bereits angemeldet.");
    }

    if (players.some(p => p.name.toLowerCase() === name.toLowerCase())) {
      return socket.emit("errorMessage", "Name bereits vergeben.");
    }

    if (players.length >= MAX_PLAYERS) {
      return socket.emit("errorMessage", "Lobby ist voll.");
    }

    const player = {
      id: socket.id,
      name,
      lives: 6000,
      score: 0,
      active: true,
      guess: null
    };

    players.push(player);
    socket.data.playerId = socket.id;
    socket.join(ROOM);

    socket.emit("joined", {
      id: socket.id,
      room: ROOM
    });

    broadcast();
  });

  // ADMIN ANMELDUNG
  socket.on("adminLogin", data => {
    const username = String(data?.username || "");
    const password = String(data?.password || "");
    const expected = admins[username];

    if (!expected || password !== expected) {
      return socket.emit("adminLoginResult", {
        success: false,
        message: "Anmeldung fehlgeschlagen."
      });
    }

    socket.data.isAdmin = true;
    socket.join(ROOM);

    socket.emit("adminLoginResult", {
      success: true
    });

    broadcast();
  });

  // ZIEL FESTLEGEN
  socket.on("setTarget", coords => {
    if (!socket.data.isAdmin) return;

    const position = validCoordinates(coords);
    if (!position) return;

    target = position;
    socket.emit("targetSaved", true);
  });

  // RUNDENDAUER
  socket.on("setDuration", seconds => {
    if (!socket.data.isAdmin) return;

    const duration = Number(seconds);
    if (!Number.isFinite(duration)) return;

    roundDuration = Math.max(15, Math.min(600, duration));
    broadcast();
  });

  // RUNDE STARTEN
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
      panoramaUrl =
        "https://www.google.com/maps/embed/v1/streetview" +
        `?key=${encodeURIComponent(key)}` +
        `&location=${encodeURIComponent(target.lat + "," + target.lng)}`;
    }

    io.to(ROOM).emit("roundStarted", {
      panoramaUrl,
      duration: roundDuration
    });

    broadcast();

    roundTimer = setTimeout(endRound, roundDuration * 1000);
  });

  // TIPP ABGEBEN
  socket.on("submitGuess", coords => {
    if (!roundActive) return;

    const player = players.find(p => p.id === socket.id);
    if (!player || !player.active || player.guess) return;

    const position = validCoordinates(coords);
    if (!position) return;

    player.guess = position;
    socket.emit("guessReceived");
  });

  // RUNDE BEENDEN
  socket.on("endRound", () => {
    if (socket.data.isAdmin) endRound();
  });

  // SPIELER ANPASSEN
  socket.on("adjustPlayer", data => {
    if (!socket.data.isAdmin) return;

    const player = players.find(p => p.id === data?.id);
    if (!player) return;

    if (data.lives !== undefined) {
      const lives = Number(data.lives);
      if (Number.isFinite(lives)) {
        player.lives = Math.max(0, Math.min(6000, lives));
        player.active = player.lives > 0;
      }
    }

    if (data.score !== undefined) {
      const score = Number(data.score);
      if (Number.isFinite(score)) {
        player.score = Math.max(0, score);
      }
    }

    broadcast();
  });

  // SPIELER ENTFERNEN
  socket.on("removePlayer", id => {
    if (!socket.data.isAdmin) return;

    const player = players.find(p => p.id === id);
    if (!player) return;

    io.to(id).emit("removed");
    players = players.filter(p => p.id !== id);
    broadcast();
  });

  // SPIEL ZURÜCKSETZEN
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

  // VERBINDUNG GETRENNT
  socket.on("disconnect", () => {
    players = players.filter(p => p.id !== socket.id);
    broadcast();
  });
});

// RUNDE AUSWERTEN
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

// SERVER STATUS
app.get("/health", (req, res) => {
  res.json({
    status: "online",
    game: "GeoStart",
    players: players.length
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("GeoStart läuft auf Port " + PORT);
});
