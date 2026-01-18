const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());

const users = {};
const rooms = {};
const withdraws = [];
const leaderboard = {};

app.post("/auth", (req, res) => {
  const { uid } = req.body;
  if (!users[uid]) users[uid] = { balance: 100, wins: 0 };
  res.json({ ok: true });
});

app.get("/wallet", (req, res) => {
  res.json({ balance: users[req.query.uid]?.balance || 0 });
});

function findRoom() {
  for (const r of Object.values(rooms)) {
    if (r.status === "waiting" && Object.keys(r.players).length < 20) return r;
  }
  const id = "room_" + Date.now();
  rooms[id] = {
    id,
    players: {},
    status: "waiting",
    countdown: 15,
    numbers: [],
    seed: crypto.randomBytes(16).toString("hex"),
    nonce: 0
  };
  return rooms[id];
}

io.on("connection", socket => {
  socket.on("join_game", ({ uid, card }) => {
    if (!users[uid] || users[uid].balance < 10) return;
    const room = findRoom();
    if (room.status !== "waiting") return;

    users[uid].balance -= 10;
    room.players[uid] = { card, socketId: socket.id };
    socket.join(room.id);

    io.to(room.id).emit("players", Object.keys(room.players).length);
    if (Object.keys(room.players).length >= 2) startCountdown(room);
  });
});

function startCountdown(room) {
  if (room.status !== "waiting") return;
  room.status = "countdown";
  const timer = setInterval(() => {
    room.countdown--;
    io.to(room.id).emit("countdown", room.countdown);
    if (room.countdown <= 0) {
      clearInterval(timer);
      room.status = "playing";
      startDraw(room);
    }
  }, 1000);
}

function startDraw(room) {
  const drawTimer = setInterval(() => {
    if (room.status !== "playing") {
      clearInterval(drawTimer);
      return;
    }
    const hash = crypto.createHash("sha256").update(room.seed + room.nonce++).digest("hex");
    const num = (parseInt(hash.slice(0, 8), 16) % 25) + 1;
    if (room.numbers.includes(num)) return;
    room.numbers.push(num);
    io.to(room.id).emit("draw", num);

    for (const uid in room.players) {
      if (room.players[uid].card === num) {
        users[uid].balance += 50;
        users[uid].wins++;
        leaderboard[uid] = users[uid].wins;
        io.to(room.players[uid].socketId).emit("win", { amount: 50 });
        room.status = "finished";
        clearInterval(drawTimer);
        break;
      }
    }
  }, 3000);
}

app.post("/wallet/withdraw", (req, res) => {
  withdraws.push({ ...req.body, status: "pending" });
  res.json({ ok: true });
});

app.get("/admin/withdraws", (req, res) => {
  if (req.headers.admin_key !== process.env.ADMIN_KEY) return res.sendStatus(403);
  res.json(withdraws);
});

app.post("/admin/withdraw/approve", (req, res) => {
  if (req.headers.admin_key !== process.env.ADMIN_KEY) return res.sendStatus(403);
  const w = withdraws[req.body.id];
  if (!w || w.status !== "pending") return res.sendStatus(400);
  users[w.uid].balance -= w.amount;
  w.status = "approved";
  res.json({ ok: true });
});

app.get("/", (req, res) => {
  res.send(`<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1">
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<script src="/socket.io/socket.io.js"></script>
<style>
body{margin:0;background:#020617;color:white;font-family:sans-serif}
.grid{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;padding:16px}
.cell{background:#020617;padding:20px;border-radius:12px;text-align:center}
.cell.sel{background:#22c55e;color:black}
button{width:90%;margin:10px;padding:14px;border:none;border-radius:12px}
</style>
</head>
<body>
<h3 style="text-align:center">🎱 Bingo</h3>
<div id="status" style="text-align:center">Select number</div>
<div class="grid" id="grid"></div>
<button onclick="join()">JOIN GAME</button>
<script>
const tg=Telegram.WebApp;tg.expand();
const uid=tg.initDataUnsafe.user.id;
const socket=io();
let sel=null;
fetch("/auth",{method:"POST",headers:{'Content-Type':'application/json'},body:JSON.stringify({uid})});
for(let i=1;i<=25;i++){
  const d=document.createElement("div");
  d.className="cell";
  d.innerText=i;
  d.onclick=()=>{document.querySelectorAll('.cell').forEach(c=>c.classList.remove('sel'));d.classList.add('sel');sel=i;}
  grid.appendChild(d);
}
function join(){ if(!sel) return alert("Pick number"); socket.emit("join_game",{uid,card:sel}); }
socket.on("players",n=>status.innerText="Players: "+n);
socket.on("countdown",t=>status.innerText="Starts in "+t);
socket.on("draw",n=>status.innerText="Draw: "+n);
socket.on("win",w=>alert("YOU WON "+w.amount));
</script>
</body>
</html>`);
});

server.listen(process.env.PORT || 3000, () => console.log("🚀 Bingo server running"));