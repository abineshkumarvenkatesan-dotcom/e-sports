import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import Database from "better-sqlite3";
import dotenv from "dotenv";
import multer from "multer";
import fs from "fs";
import { Server } from "socket.io";
import http from "http";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = new Database("nexus.db");
const JWT_SECRET = process.env.JWT_SECRET || "nexus-secret-key-123";

// Initialize Database
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    email TEXT UNIQUE,
    password TEXT,
    role TEXT DEFAULT 'player',
    bio TEXT,
    avatar_url TEXT,
    banner_url TEXT,
    manual_wins INTEGER DEFAULT 0,
    manual_mvps INTEGER DEFAULT 0,
    monthly_manual_wins INTEGER DEFAULT 0,
    monthly_manual_mvps INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    tag TEXT,
    description TEXT,
    logo_url TEXT,
    owner_id INTEGER,
    manual_wins INTEGER DEFAULT 0,
    monthly_manual_wins INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(owner_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS team_members (
    team_id INTEGER,
    user_id INTEGER,
    role TEXT DEFAULT 'member',
    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(team_id, user_id),
    FOREIGN KEY(team_id) REFERENCES teams(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS tournaments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    game_type TEXT,
    format TEXT,
    type TEXT DEFAULT 'squad',
    status TEXT DEFAULT 'upcoming',
    start_date DATETIME,
    description TEXT,
    prize_pool TEXT,
    max_teams INTEGER,
    image_url TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS tournament_registrations (
    tournament_id INTEGER,
    team_id INTEGER,
    status TEXT DEFAULT 'pending',
    registered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(tournament_id, team_id),
    FOREIGN KEY(tournament_id) REFERENCES tournaments(id),
    FOREIGN KEY(team_id) REFERENCES teams(id)
  );

  CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id INTEGER,
    team1_id INTEGER,
    team2_id INTEGER,
    scheduled_at DATETIME,
    status TEXT DEFAULT 'scheduled',
    winner_id INTEGER,
    score1 INTEGER,
    score2 INTEGER,
    mvp_user_id INTEGER,
    FOREIGN KEY(tournament_id) REFERENCES tournaments(id),
    FOREIGN KEY(team1_id) REFERENCES teams(id),
    FOREIGN KEY(team2_id) REFERENCES teams(id),
    FOREIGN KEY(winner_id) REFERENCES teams(id),
    FOREIGN KEY(mvp_user_id) REFERENCES users(id)
  );

  CREATE INDEX IF NOT EXISTS idx_matches_scheduled_at ON matches(scheduled_at);
  CREATE INDEX IF NOT EXISTS idx_matches_winner_status ON matches(winner_id, status);
  CREATE INDEX IF NOT EXISTS idx_matches_mvp_status ON matches(mvp_user_id, status);

  CREATE TABLE IF NOT EXISTS community_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    content TEXT,
    image_url TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS post_likes (
    post_id INTEGER,
    user_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(post_id, user_id),
    FOREIGN KEY(post_id) REFERENCES community_posts(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS post_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER,
    user_id INTEGER,
    content TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(post_id) REFERENCES community_posts(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS friends (
    user_id1 INTEGER,
    user_id2 INTEGER,
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(user_id1, user_id2),
    FOREIGN KEY(user_id1) REFERENCES users(id),
    FOREIGN KEY(user_id2) REFERENCES users(id)
  );
`);

try { db.exec("ALTER TABLE users ADD COLUMN manual_wins INTEGER DEFAULT 0"); } catch (e) {}
try { db.exec("ALTER TABLE users ADD COLUMN manual_mvps INTEGER DEFAULT 0"); } catch (e) {}
try { db.exec("ALTER TABLE users ADD COLUMN monthly_manual_wins INTEGER DEFAULT 0"); } catch (e) {}
try { db.exec("ALTER TABLE users ADD COLUMN monthly_manual_mvps INTEGER DEFAULT 0"); } catch (e) {}
try { db.exec("ALTER TABLE users ADD COLUMN banner_url TEXT"); } catch (e) {}

try { db.exec("ALTER TABLE teams ADD COLUMN manual_wins INTEGER DEFAULT 0"); } catch (e) {}
try { db.exec("ALTER TABLE teams ADD COLUMN monthly_manual_wins INTEGER DEFAULT 0"); } catch (e) {}

// Migration: Ensure image_url and max_teams exist in tournaments
try {
  db.exec("ALTER TABLE tournaments ADD COLUMN image_url TEXT");
} catch (e) {}
try {
  db.exec("ALTER TABLE tournaments ADD COLUMN max_teams INTEGER DEFAULT 16");
} catch (e) {}
try {
  db.exec("ALTER TABLE tournaments ADD COLUMN type TEXT DEFAULT 'squad'");
} catch (e) {}

// Normalize game types
db.exec("UPDATE tournaments SET game_type = 'PC' WHERE game_type NOT IN ('PC', 'Mobile')");

// Seed Data
const userCount = db.prepare("SELECT COUNT(*) as count FROM users").get() as any;
if (userCount.count === 0) {
  const hashedPassword = bcrypt.hashSync("password123", 10);
  db.prepare("INSERT INTO users (username, email, password, role, bio) VALUES (?, ?, ?, ?, ?)").run(
    "NexusAdmin", "admin@nexus.gg", hashedPassword, "admin", "System Administrator"
  );
  db.prepare("INSERT INTO users (username, email, password, role, bio) VALUES (?, ?, ?, ?, ?)").run(
    "ProGamer99", "pro@nexus.gg", hashedPassword, "player", "Competitive FPS Player"
  );
  db.prepare("INSERT INTO users (username, email, password, role, bio) VALUES (?, ?, ?, ?, ?)").run(
    "ShadowSlayer", "shadow@nexus.gg", hashedPassword, "player", "MOBA Specialist"
  );

  db.prepare("INSERT INTO tournaments (name, game_type, format, start_date, description, prize_pool, max_teams, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    "Nexus Invitational 2026", "PC", "5v5 Single Elimination", "2026-03-15T18:00:00Z", "The biggest FPS tournament of the year.", "$50,000", 16, "https://picsum.photos/seed/invitational/800/400"
  );
  db.prepare("INSERT INTO tournaments (name, game_type, format, start_date, description, prize_pool, max_teams, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    "MOBA Masters", "Mobile", "5v5 Round Robin", "2026-04-01T14:00:00Z", "Battle for supremacy in the arena.", "$25,000", 32, "https://picsum.photos/seed/moba/800/400"
  );

  db.prepare("INSERT INTO community_posts (user_id, content) VALUES (?, ?)").run(
    1, "Welcome to the Nexus E-Sports Platform! Get ready for the 2026 season."
  );
  db.prepare("INSERT INTO community_posts (user_id, content) VALUES (?, ?)").run(
    2, "Looking for a team for the Nexus Invitational. DM me!"
  );
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"]
    }
  });

  io.on("connection", (socket) => {
    console.log("Client connected:", socket.id);
    socket.on("disconnect", () => {
      console.log("Client disconnected:", socket.id);
    });
  });

  app.use(express.json());

  // Ensure uploads directory exists
  const uploadsDir = path.join(__dirname, "uploads");
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir);
  }

  // Configure Multer
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, uploadsDir);
    },
    filename: (req, file, cb) => {
      const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
      cb(null, uniqueSuffix + path.extname(file.originalname));
    },
  });
  const upload = multer({ storage });

  // Serve static files from uploads directory
  app.use("/uploads", express.static(uploadsDir));

  // Auth Middleware
  const authenticate = (req: any, res: any, next: any) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "Unauthorized" });
    try {
      req.user = jwt.verify(token, JWT_SECRET);
      next();
    } catch (e) {
      res.status(401).json({ error: "Invalid token" });
    }
  };

  const optionalAuthenticate = (req: any, res: any, next: any) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (token) {
      try {
        req.user = jwt.verify(token, JWT_SECRET);
      } catch (e) {}
    }
    next();
  };

  // --- API Routes ---

  // Auth
  app.post("/api/auth/register", async (req, res) => {
    const { username, email, password } = req.body;
    const hashedPassword = await bcrypt.hash(password, 10);
    try {
      const info = db.prepare("INSERT INTO users (username, email, password) VALUES (?, ?, ?)").run(username, email, hashedPassword);
      const token = jwt.sign({ id: info.lastInsertRowid, username, role: 'player' }, JWT_SECRET);
      res.json({ token, user: { id: info.lastInsertRowid, username, role: 'player', hasTeam: false } });
    } catch (e) {
      res.status(400).json({ error: "Username or email already exists" });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    const { email, password } = req.body;
    const user: any = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    if (user && await bcrypt.compare(password, user.password)) {
      // Bootstrap admin
      if (email === 'abineshkumarvenkatesan@gmail.com' && user.role !== 'admin') {
        db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
        user.role = 'admin';
      }
      
      const team = db.prepare("SELECT 1 FROM team_members WHERE user_id = ?").get(user.id);
      const token = jwt.sign({ id: user.id, username: user.username, role: user.role }, JWT_SECRET);
      res.json({ token, user: { id: user.id, username: user.username, role: user.role, hasTeam: !!team } });
    } else {
      res.status(401).json({ error: "Invalid credentials" });
    }
  });

  // Tournaments
  app.get("/api/tournaments", (req: any, res) => {
    const token = req.headers.authorization?.split(" ")[1];
    let userId: number | null = null;
    if (token) {
      try {
        const decoded: any = jwt.verify(token, JWT_SECRET);
        userId = decoded.id;
      } catch (e) {}
    }

    const tournaments = db.prepare(`
      SELECT 
        tournaments.*,
        (SELECT COUNT(*) FROM tournament_registrations WHERE tournament_id = tournaments.id) as current_teams,
        CASE WHEN ? IS NOT NULL AND EXISTS (
          SELECT 1 FROM tournament_registrations 
          JOIN team_members ON tournament_registrations.team_id = team_members.team_id
          WHERE tournament_registrations.tournament_id = tournaments.id 
          AND team_members.user_id = ?
        ) THEN 1 ELSE 0 END as is_registered
      FROM tournaments 
      ORDER BY start_date DESC
    `).all(userId, userId);
    res.json(tournaments);
  });

  app.post("/api/tournaments", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    const { name, game_type, format, type, start_date, description, prize_pool, max_teams, image_url } = req.body;
    const info = db.prepare("INSERT INTO tournaments (name, game_type, format, type, start_date, description, prize_pool, max_teams, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      name, game_type, format, type || 'squad', start_date, description, prize_pool, max_teams, image_url
    );
    res.json({ id: info.lastInsertRowid });
  });

  app.put("/api/tournaments/:id", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    const { name, game_type, format, type, start_date, description, prize_pool, max_teams, image_url } = req.body;
    const tournamentId = req.params.id;
    
    try {
      db.prepare(`
        UPDATE tournaments 
        SET name = ?, game_type = ?, format = ?, type = ?, start_date = ?, description = ?, prize_pool = ?, max_teams = ?, image_url = ?
        WHERE id = ?
      `).run(name, game_type, format, type || 'squad', start_date, description, prize_pool, max_teams, image_url, tournamentId);
      res.json({ success: true });
    } catch (e) {
      console.error("Update tournament error:", e);
      res.status(500).json({ error: "Failed to update tournament" });
    }
  });

  app.delete("/api/tournaments/:id", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    const tournamentId = req.params.id;
    
    try {
      // Use a transaction to ensure all related data is deleted
      const deleteTransaction = db.transaction(() => {
        db.prepare("DELETE FROM matches WHERE tournament_id = ?").run(tournamentId);
        db.prepare("DELETE FROM tournament_registrations WHERE tournament_id = ?").run(tournamentId);
        db.prepare("DELETE FROM tournaments WHERE id = ?").run(tournamentId);
      });
      
      deleteTransaction();
      res.json({ success: true });
    } catch (e) {
      console.error("Delete tournament error:", e);
      res.status(500).json({ error: "Failed to delete tournament. It may have active matches or registrations." });
    }
  });

  app.post("/api/tournaments/:id/register", authenticate, (req: any, res) => {
    const tournamentId = req.params.id;
    
    // Check if tournament exists and is not full
    const tournament: any = db.prepare("SELECT * FROM tournaments WHERE id = ?").get(tournamentId);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });
    
    const regCount: any = db.prepare("SELECT COUNT(*) as count FROM tournament_registrations WHERE tournament_id = ?").get(tournamentId);
    if (regCount.count >= tournament.max_teams) {
      return res.status(400).json({ error: "Tournament is full" });
    }

    // Find the team the user belongs to
    const team: any = db.prepare(`
      SELECT teams.id FROM teams 
      JOIN team_members ON teams.id = team_members.team_id 
      WHERE team_members.user_id = ?
    `).get(req.user.id);
    
    if (!team) return res.status(400).json({ error: "You must be a member of a team to register. Create one in your profile." });
    
    try {
      db.prepare("INSERT INTO tournament_registrations (tournament_id, team_id) VALUES (?, ?)").run(tournamentId, team.id);
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: "Your team is already registered for this tournament" });
    }
  });

  app.get("/api/tournaments/:id/registrations", (req, res) => {
    const regs = db.prepare(`
      SELECT teams.*, tournament_registrations.status as reg_status
      FROM tournament_registrations
      JOIN teams ON tournament_registrations.team_id = teams.id
      WHERE tournament_registrations.tournament_id = ?
    `).all(req.params.id);
    res.json(regs);
  });

  // Matches
  app.get("/api/tournaments/:id/matches", (req, res) => {
    const matches = db.prepare(`
      SELECT matches.*, t1.name as team1_name, t2.name as team2_name
      FROM matches
      JOIN teams t1 ON matches.team1_id = t1.id
      JOIN teams t2 ON matches.team2_id = t2.id
      WHERE tournament_id = ?
    `).all(req.params.id);
    res.json(matches);
  });

  app.post("/api/matches", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    const { tournament_id, team1_id, team2_id, scheduled_at } = req.body;
    const info = db.prepare("INSERT INTO matches (tournament_id, team1_id, team2_id, scheduled_at) VALUES (?, ?, ?, ?)").run(tournament_id, team1_id, team2_id, scheduled_at);
    res.json({ id: info.lastInsertRowid });
  });

  app.post("/api/matches/:id/result", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    const { winner_id, score1, score2, mvp_user_id } = req.body;
    
    db.prepare("UPDATE matches SET winner_id = ?, score1 = ?, score2 = ?, mvp_user_id = ?, status = 'completed' WHERE id = ?")
      .run(winner_id, score1, score2, mvp_user_id ?? null, req.params.id);

    res.json({ success: true });
  });

  app.delete("/api/matches/:id", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    db.prepare("DELETE FROM matches WHERE id = ?").run(req.params.id);
    res.json({ success: true });
  });

  // Teams
  app.get("/api/teams", (req, res) => {
    const teams = db.prepare(`
      SELECT t.*, u.username as owner_name, 
      (SELECT COUNT(*) FROM team_members tm WHERE tm.team_id = t.id) as member_count
      FROM teams t
      JOIN users u ON t.owner_id = u.id
    `).all();
    res.json(teams);
  });

  app.post("/api/teams", authenticate, (req: any, res) => {
    const { name, tag, description } = req.body;
    try {
      const info = db.prepare("INSERT INTO teams (name, tag, description, owner_id) VALUES (?, ?, ?, ?)").run(name, tag, description, req.user.id);
      db.prepare("INSERT INTO team_members (team_id, user_id, role) VALUES (?, ?, ?)").run(info.lastInsertRowid, req.user.id, 'owner');
      res.json({ id: info.lastInsertRowid });
    } catch (e) {
      res.status(400).json({ error: "Team name already exists" });
    }
  });

  app.put("/api/teams/:id", authenticate, (req: any, res) => {
    const { name, tag, description } = req.body;
    const teamId = req.params.id;
    
    // Check ownership
    const team: any = db.prepare("SELECT * FROM teams WHERE id = ?").get(teamId);
    if (!team) return res.status(404).json({ error: "Team not found" });
    if (team.owner_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      db.prepare("UPDATE teams SET name = ?, tag = ?, description = ? WHERE id = ?")
        .run(name, tag, description || '', teamId);
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: "Team name already exists" });
    }
  });

  // Community Feed
  app.get("/api/posts", optionalAuthenticate, (req: any, res) => {
    const userId = req.user?.id || 0;
    const posts = db.prepare(`
      SELECT 
        cp.*, 
        u.username, 
        u.avatar_url,
        (SELECT COUNT(*) FROM post_likes WHERE post_id = cp.id) as likes_count,
        (SELECT COUNT(*) FROM post_comments WHERE post_id = cp.id) as comments_count,
        EXISTS (SELECT 1 FROM post_likes WHERE post_id = cp.id AND user_id = ?) as is_liked
      FROM community_posts cp
      JOIN users u ON cp.user_id = u.id 
      ORDER BY cp.created_at DESC
    `).all(userId);
    res.json(posts);
  });

  app.post("/api/posts", authenticate, (req: any, res) => {
    const { content, image_url } = req.body;
    const info = db.prepare("INSERT INTO community_posts (user_id, content, image_url) VALUES (?, ?, ?)").run(req.user.id, content, image_url || null);
    io.emit("posts:updated");
    res.json({ id: info.lastInsertRowid });
  });

  app.post("/api/posts/:id/like", authenticate, (req: any, res) => {
    const postId = req.params.id;
    const userId = req.user.id;
    
    const existing = db.prepare("SELECT * FROM post_likes WHERE post_id = ? AND user_id = ?").get(postId, userId);
    if (existing) {
      db.prepare("DELETE FROM post_likes WHERE post_id = ? AND user_id = ?").run(postId, userId);
    } else {
      db.prepare("INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)").run(postId, userId);
    }
    
    io.emit("posts:updated");
    res.json({ success: true });
  });

  app.get("/api/posts/:id/comments", (req, res) => {
    const comments = db.prepare(`
      SELECT pc.*, u.username, u.avatar_url 
      FROM post_comments pc
      JOIN users u ON pc.user_id = u.id 
      WHERE pc.post_id = ?
      ORDER BY pc.created_at ASC
    `).all(req.params.id);
    res.json(comments);
  });

  app.post("/api/posts/:id/comments", authenticate, (req: any, res) => {
    const { content } = req.body;
    const info = db.prepare("INSERT INTO post_comments (post_id, user_id, content) VALUES (?, ?, ?)").run(req.params.id, req.user.id, content);
    io.emit("posts:updated");
    res.json({ id: info.lastInsertRowid });
  });

  app.delete("/api/posts/:id", authenticate, (req: any, res) => {
    const postId = req.params.id;
    const post: any = db.prepare("SELECT * FROM community_posts WHERE id = ?").get(postId);
    
    if (!post) return res.status(404).json({ error: "Post not found" });
    if (post.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: "Unauthorized" });
    }

    db.prepare("DELETE FROM post_likes WHERE post_id = ?").run(postId);
    db.prepare("DELETE FROM post_comments WHERE post_id = ?").run(postId);
    db.prepare("DELETE FROM community_posts WHERE id = ?").run(postId);
    
    io.emit("posts:updated");
    res.json({ success: true });
  });

  app.get("/api/admin/players", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    const players = db.prepare("SELECT id, username, email, role, created_at FROM users ORDER BY created_at DESC").all();
    res.json(players);
  });

  app.delete("/api/admin/players/:id", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    const userId = req.params.id;
    
    // Don't delete self
    if (userId == req.user.id) return res.status(400).json({ error: "Cannot delete yourself" });

    // Find teams owned by this user and delete them properly
    const ownedTeams = db.prepare("SELECT id FROM teams WHERE owner_id = ?").all(userId);
    for (const team of ownedTeams as any[]) {
      db.prepare("DELETE FROM team_members WHERE team_id = ?").run(team.id);
      db.prepare("DELETE FROM tournament_registrations WHERE team_id = ?").run(team.id);
      db.prepare("DELETE FROM matches WHERE team1_id = ? OR team2_id = ?").run(team.id, team.id);
      db.prepare("DELETE FROM teams WHERE id = ?").run(team.id);
    }

    db.prepare("DELETE FROM post_likes WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM post_comments WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM community_posts WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM team_members WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
    
    res.json({ success: true });
  });

  app.delete("/api/admin/teams/:id", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    const teamId = req.params.id;
    
    db.prepare("DELETE FROM team_members WHERE team_id = ?").run(teamId);
    db.prepare("DELETE FROM tournament_registrations WHERE team_id = ?").run(teamId);
    db.prepare("DELETE FROM matches WHERE team1_id = ? OR team2_id = ?").run(teamId, teamId);
    db.prepare("DELETE FROM teams WHERE id = ?").run(teamId);
    
    res.json({ success: true });
  });

  // Player Stats & Profile
  app.get("/api/players/:id", (req, res) => {
    const user: any = db.prepare("SELECT id, username, role, bio, avatar_url, banner_url, manual_wins, manual_mvps, created_at FROM users WHERE id = ?").get(req.params.id);
    if (!user) return res.status(404).json({ error: "Player not found" });
    
    const team: any = db.prepare(`
      SELECT teams.* FROM teams
      JOIN team_members ON teams.id = team_members.team_id
      WHERE team_members.user_id = ?
    `).get(user.id);

    const wins = db.prepare(`
      SELECT COUNT(*) as count 
      FROM matches m 
      JOIN team_members tm ON m.winner_id = tm.team_id 
      WHERE tm.user_id = ? AND m.status = 'completed'
    `).get(user.id);

    const mvps = db.prepare(`
      SELECT COUNT(*) as count 
      FROM matches m 
      WHERE m.mvp_user_id = ? AND m.status = 'completed'
    `).get(user.id);

    const registered_tournaments = team ? db.prepare(`
      SELECT tournaments.* FROM tournaments
      JOIN tournament_registrations ON tournaments.id = tournament_registrations.tournament_id
      WHERE tournament_registrations.team_id = ?
    `).all(team.id) : [];

    const matches = db.prepare(`
      SELECT matches.*, t1.name as team1_name, t2.name as team2_name, tournaments.name as tournament_name
      FROM matches
      JOIN teams t1 ON matches.team1_id = t1.id
      JOIN teams t2 ON matches.team2_id = t2.id
      JOIN tournaments ON matches.tournament_id = tournaments.id
      WHERE matches.team1_id IN (SELECT team_id FROM team_members WHERE user_id = ?)
         OR matches.team2_id IN (SELECT team_id FROM team_members WHERE user_id = ?)
      ORDER BY scheduled_at DESC
    `).all(user.id, user.id);

    res.json({ 
      ...user, 
      team, 
      registered_tournaments, 
      matches,
      stats: {
        wins: (wins as any).count + user.manual_wins,
        mvps: (mvps as any).count + user.manual_mvps
      }
    });
  });

  app.put("/api/players/:id", authenticate, (req: any, res) => {
    const { id } = req.params;
    const { username, bio, avatar_url, banner_url } = req.body;

    if (parseInt(id) !== req.user.id) {
      return res.status(403).json({ error: "You can only edit your own profile" });
    }

    try {
      db.prepare("UPDATE users SET username = ?, bio = ?, avatar_url = ?, banner_url = ? WHERE id = ?").run(username, bio, avatar_url, banner_url, id);
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: "Username already exists" });
    }
  });

  app.post("/api/players/:id/stats", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    const { type, amount } = req.body;
    if (!['wins', 'mvps'].includes(type)) return res.status(400).json({ error: "Invalid type" });
    if (typeof amount !== 'number') return res.status(400).json({ error: "Invalid amount" });
    
    const column = type === 'wins' ? 'manual_wins' : 'manual_mvps';
    const monthlyColumn = type === 'wins' ? 'monthly_manual_wins' : 'monthly_manual_mvps';
    
    try {
      db.prepare(`UPDATE users SET ${column} = COALESCE(${column}, 0) + ?, ${monthlyColumn} = COALESCE(${monthlyColumn}, 0) + ? WHERE id = ?`).run(amount, amount, req.params.id);
      res.json({ success: true });
    } catch (e) {
      console.error("Update player stats error:", e);
      res.status(500).json({ error: "Failed to update player stats" });
    }
  });

  app.post("/api/teams/:id/stats", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    const { amount } = req.body;
    if (typeof amount !== 'number') return res.status(400).json({ error: "Invalid amount" });
    
    try {
      db.prepare(`UPDATE teams SET manual_wins = COALESCE(manual_wins, 0) + ?, monthly_manual_wins = COALESCE(monthly_manual_wins, 0) + ? WHERE id = ?`).run(amount, amount, req.params.id);
      res.json({ success: true });
    } catch (e) {
      console.error("Update team stats error:", e);
      res.status(500).json({ error: "Failed to update team stats" });
    }
  });

  app.post("/api/admin/reset-monthly", authenticate, (req: any, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: "Admin only" });
    try {
      db.prepare("UPDATE users SET monthly_manual_wins = 0, monthly_manual_mvps = 0").run();
      db.prepare("UPDATE teams SET monthly_manual_wins = 0").run();
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: "Failed to reset monthly stats" });
    }
  });

  // Leaderboard
  app.get("/api/leaderboard", (req, res) => {
    const period = req.query.period || 'all';
    const isMonthly = period === 'monthly';

    try {
      const players = db.prepare(`
        WITH match_wins AS (
          SELECT tm.user_id, COUNT(*) as wins
          FROM matches m
          JOIN team_members tm ON m.winner_id = tm.team_id
          WHERE m.status = 'completed'
          ${isMonthly ? "AND m.scheduled_at >= date('now', 'start of month') AND m.scheduled_at < date('now', 'start of month', '+1 month')" : ""}
          GROUP BY tm.user_id
        ),
        match_mvps AS (
          SELECT m.mvp_user_id as user_id, COUNT(*) as mvps
          FROM matches m
          WHERE m.status = 'completed'
          ${isMonthly ? "AND m.scheduled_at >= date('now', 'start of month') AND m.scheduled_at < date('now', 'start of month', '+1 month')" : ""}
          GROUP BY m.mvp_user_id
        )
        SELECT 
          u.id, u.username, u.avatar_url,
          COALESCE(mw.wins, 0) + COALESCE(${isMonthly ? "u.monthly_manual_wins" : "u.manual_wins"}, 0) as wins,
          COALESCE(mm.mvps, 0) + COALESCE(${isMonthly ? "u.monthly_manual_mvps" : "u.manual_mvps"}, 0) as mvps,
          ( (COALESCE(mw.wins, 0) + COALESCE(${isMonthly ? "u.monthly_manual_wins" : "u.manual_wins"}, 0)) * 25 + 
            (COALESCE(mm.mvps, 0) + COALESCE(${isMonthly ? "u.monthly_manual_mvps" : "u.manual_mvps"}, 0)) * 10 ) as total_points
        FROM users u
        LEFT JOIN match_wins mw ON u.id = mw.user_id
        LEFT JOIN match_mvps mm ON u.id = mm.user_id
        WHERE u.role != 'admin'
        ORDER BY total_points DESC
        LIMIT 50
      `).all();
      res.json(players);
    } catch (e) {
      console.error("Leaderboard error:", e);
      res.status(500).json({ error: "Failed to fetch leaderboard" });
    }
  });

  app.get("/api/leaderboard/teams", (req, res) => {
    const period = req.query.period || 'all';
    const isMonthly = period === 'monthly';

    try {
      const teams = db.prepare(`
        WITH match_wins AS (
          SELECT m.winner_id as team_id, COUNT(*) as wins
          FROM matches m
          WHERE m.status = 'completed'
          ${isMonthly ? "AND m.scheduled_at >= date('now', 'start of month') AND m.scheduled_at < date('now', 'start of month', '+1 month')" : ""}
          GROUP BY m.winner_id
        ),
        total_match_wins AS (
          SELECT m.winner_id as team_id, COUNT(*) as wins
          FROM matches m
          WHERE m.status = 'completed'
          GROUP BY m.winner_id
        )
        SELECT 
          t.id, t.name, t.tag, t.logo_url,
          COALESCE(mw.wins, 0) + COALESCE(${isMonthly ? "t.monthly_manual_wins" : "t.manual_wins"}, 0) as monthly_wins,
          COALESCE(tmw.wins, 0) + COALESCE(t.manual_wins, 0) as total_wins
        FROM teams t
        LEFT JOIN match_wins mw ON t.id = mw.team_id
        LEFT JOIN total_match_wins tmw ON t.id = tmw.team_id
        ORDER BY monthly_wins DESC, total_wins DESC
        LIMIT 50
      `).all();
      res.json(teams);
    } catch (e) {
      console.error("Team leaderboard error:", e);
      res.status(500).json({ error: "Failed to fetch team leaderboard" });
    }
  });

  app.get("/api/matches/:id/players", (req, res) => {
    const match: any = db.prepare("SELECT team1_id, team2_id FROM matches WHERE id = ?").get(req.params.id);
    if (!match) return res.status(404).json({ error: "Match not found" });
    
    const players = db.prepare(`
      SELECT users.id, users.username, teams.name as team_name
      FROM users
      JOIN team_members ON users.id = team_members.user_id
      JOIN teams ON team_members.team_id = teams.id
      WHERE team_members.team_id IN (?, ?)
    `).all(match.team1_id, match.team2_id);
    
    res.json(players);
  });

  // File Upload
  app.post("/api/upload", authenticate, upload.single("image"), (req: any, res) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const imageUrl = `/uploads/${req.file.filename}`;
    res.json({ url: imageUrl });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  const PORT = 3000;
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
