import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client/web";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 5500);

const DEFAULT_AVATAR =
  "https://img.magnific.com/free-vector/user-blue-gradient_78370-4692.jpg?semt=ais_hybrid&w=740&q=80";
const GUEST_AVATAR = DEFAULT_AVATAR;
const UPLOAD_DIR = path.join(__dirname, "uploads", "poruke");
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

const turso = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const COOKIE_NAME = "odlutaliste_sid";
const GUEST_COOKIE_NAME = "odlutaliste_guest_sid";
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7;
const GUEST_MAX_AGE_SEC = 60 * 60 * 24;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const MESECI = {
  Januar: "01", Februar: "02", Mart: "03", April: "04", Maj: "05", Jun: "06",
  Jul: "07", Avgust: "08", Septembar: "09", Oktobar: "10", Novembar: "11", Decembar: "12",
};

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const [salt, originalHex] = String(stored || "").split(":");
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, "hex");
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function buildBirthDate(dan, mesec, godina) {
  const m = MESECI[mesec] || String(mesec || "").padStart(2, "0");
  const d = String(dan || "").padStart(2, "0");
  const y = String(godina || "");
  if (!/^\d{4}$/.test(y) || !/^\d{2}$/.test(m) || !/^\d{2}$/.test(d)) return null;
  const iso = `${y}-${m}-${d}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10) === iso ? iso : null;
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req) {
  return req.secure || String(req.headers["x-forwarded-proto"] || "").toLowerCase() === "https";
}

function signSession(payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifySession(token) {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function setSessionCookie(req, res, userId) {
  const token = signSession({ uid: Number(userId), exp: Date.now() + SESSION_MAX_AGE_SEC * 1000 });
  const secure = isHttpsRequest(req) ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SEC}${secure}`
  );
}

function clearSessionCookie(req, res) {
  const secure = isHttpsRequest(req) ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`);
}

function getOrCreateGuest(req, res) {
  const cookies = parseCookies(req);
  const existing = verifySession(cookies[GUEST_COOKIE_NAME]);
  if (existing?.gid) {
    return {
      guestId: String(existing.gid),
      nadimak: String(existing.gnick || `Gost_${String(existing.gid).slice(0, 4)}`),
    };
  }
  const gid = crypto.randomBytes(6).toString("hex");
  const gnick = `Gost_${gid.slice(0, 4)}`;
  const token = signSession({ gid, gnick, exp: Date.now() + GUEST_MAX_AGE_SEC * 1000 });
  const secure = isHttpsRequest(req) ? "; Secure" : "";
  res.append(
    "Set-Cookie",
    `${GUEST_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${GUEST_MAX_AGE_SEC}${secure}`
  );
  return { guestId: gid, nadimak: gnick };
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function normalizePair(a, b) {
  const x = Number(a);
  const y = Number(b);
  return x < y ? [x, y] : [y, x];
}

function sanitizeSlug(raw) {
  return String(raw || "").toLowerCase().replace(/[^a-z0-9_-]/g, "");
}

function isSuspendedUntil(suspendovanDo) {
  if (!suspendovanDo) return false;
  const dt = new Date(`${String(suspendovanDo).replace(" ", "T")}Z`);
  return !Number.isNaN(dt.getTime()) && dt > new Date();
}

async function getSessionUser(req) {
  const cookies = parseCookies(req);
  const session = verifySession(cookies[COOKIE_NAME]);
  if (!session?.uid) return null;

  const found = await turso.execute({
    sql: `
      SELECT id, ime, nadimak, korisnicki_id, uloga, aktivan, avatar_url, suspendovan_do, opomene
      FROM korisnici
      WHERE id = ?
      LIMIT 1
    `,
    args: [session.uid],
  });
  if (found.rows.length === 0 || !Number(found.rows[0].aktivan)) return null;

  const u = found.rows[0];
  if (isSuspendedUntil(u.suspendovan_do)) return null;

  return {
    id: Number(u.id),
    ime: u.ime,
    nadimak: u.nadimak,
    korisnicki_id: u.korisnicki_id || String(u.id),
    uloga: u.uloga,
    avatar: u.avatar_url || DEFAULT_AVATAR,
    suspendovan_do: u.suspendovan_do || null,
    opomene: Number(u.opomene || 0),
  };
}

async function isPrivateRoomMember(slug, userId) {
  const privateRoom = await turso.execute({
    sql: "SELECT 1 FROM privatne_sobe p JOIN privatne_sobe_clanovi c ON c.soba_slug = p.slug WHERE p.slug = ? AND p.aktivna = 1 AND c.korisnik_id = ? LIMIT 1",
    args: [slug, userId],
  });
  return privateRoom.rows.length > 0;
}

async function isPrivateRoom(slug) {
  const found = await turso.execute({
    sql: "SELECT 1 FROM privatne_sobe WHERE slug = ? AND aktivna = 1 LIMIT 1",
    args: [slug],
  });
  return found.rows.length > 0;
}

async function canModerateRoom(user, slug) {
  if (!user) return false;
  if (user.uloga === "admin") return true;
  if (user.uloga !== "moderator" || !slug) return false;

  const found = await turso.execute({
    sql: "SELECT 1 FROM soba_moderatori WHERE soba_slug = ? AND korisnik_id = ? LIMIT 1",
    args: [slug, user.id],
  });
  return found.rows.length > 0;
}

function injectNavUser(html, user) {
  if (!user) {
    return html
      .replace(/<a[^>]*href="\/moje_poruke\/"[^>]*>.*?<\/a>/gi, "")
      .replace(/<a[^>]*href="\/zahtevi-za-prijavu\/"[^>]*>.*?<\/a>/gi, "");
  }

  let out = html;
  if (!["admin", "moderator"].includes(user.uloga)) {
    out = out.replace(/<a[^>]*href="\/zahtevi-za-prijavu\/"[^>]*>.*?<\/a>/gi, "");
  }

  const profileHtml = `
    <div class="nav-profil">
      <button type="button" class="nav-profil-btn" aria-expanded="false">
        <img class="nav-avatar" src="${escapeHtml(user.avatar)}" alt="Profilna slika: ${escapeHtml(user.nadimak)}" referrerpolicy="no-referrer">
        <span class="nav-ime">${escapeHtml(user.nadimak)}</span>
      </button>
      <div class="nav-dropdown">
        <a href="/podesavanja/" class="nav-dropdown-item">Podešavanja</a>
        <button type="button" class="nav-dropdown-item nav-dropdown-logout" data-logout>Odjavi se</button>
      </div>
    </div>
  `;

  return out
    .replace(/<a[^>]*href="\/prijavi_se\/"[^>]*>.*?<\/a>/gi, "")
    .replace(/<a[^>]*href="\/registruj_se\/"[^>]*>.*?<\/a>/gi, "")
    .replace(/<\/nav>/i, `${profileHtml}\n</nav>`);
}

async function buildInboxInitialState(userId) {
  if (!userId) {
    return { meId: null, razgovori: [], activePeer: null, poruke: [] };
  }

  const rows = await turso.execute({
    sql: `
      SELECT
        r.id AS razgovor_id,
        r.poslednja_poruka_at,
        CASE WHEN r.korisnik_1_id = ? THEN r.korisnik_2_id ELSE r.korisnik_1_id END AS peer_id,
        k.nadimak AS peer_nadimak,
        k.korisnicki_id AS peer_korisnicki_id,
        k.avatar_url AS peer_avatar,
        (
          SELECT p.vrsta || ':' || COALESCE(p.sadrzaj_tekst, '')
          FROM privatne_poruke p
          WHERE p.razgovor_id = r.id
          ORDER BY p.id DESC
          LIMIT 1
        ) AS poslednja_raw
      FROM razgovori r
      JOIN korisnici k
        ON k.id = CASE WHEN r.korisnik_1_id = ? THEN r.korisnik_2_id ELSE r.korisnik_1_id END
      WHERE r.korisnik_1_id = ? OR r.korisnik_2_id = ?
      ORDER BY COALESCE(r.poslednja_poruka_at, r.kreirano_at) DESC, r.id DESC
    `,
    args: [userId, userId, userId, userId],
  });

  const razgovori = rows.rows.map((r) => ({
    id: Number(r.razgovor_id),
    peer_id: Number(r.peer_id),
    nadimak: r.peer_nadimak,
    korisnicki_id: r.peer_korisnicki_id || String(r.peer_id),
    avatar: r.peer_avatar || DEFAULT_AVATAR,
    poslednja_raw: r.poslednja_raw || "",
    poslednja_poruka_at: r.poslednja_poruka_at,
  }));

  if (razgovori.length === 0) {
    return { meId: userId, razgovori: [], activePeer: null, poruke: [] };
  }

  const first = razgovori[0];
  const [k1, k2] = normalizePair(userId, first.peer_id);
  const conv = await turso.execute({
    sql: "SELECT id FROM razgovori WHERE korisnik_1_id = ? AND korisnik_2_id = ? LIMIT 1",
    args: [k1, k2],
  });

  let poruke = [];
  if (conv.rows.length > 0) {
    const razgovorId = Number(conv.rows[0].id);
    const msgs = await turso.execute({
      sql: `
        SELECT p.id, p.posiljalac_id, p.primalac_id, p.vrsta, p.sadrzaj_tekst, p.media_url, p.procitano, p.poslato_at, k.avatar_url AS posiljalac_avatar
        FROM privatne_poruke p JOIN korisnici k ON k.id = p.posiljalac_id
        WHERE p.razgovor_id = ?
        ORDER BY p.id ASC
      `,
      args: [razgovorId],
    });

    await turso.execute({
      sql: "UPDATE privatne_poruke SET procitano = 1 WHERE razgovor_id = ? AND primalac_id = ?",
      args: [razgovorId, userId],
    });

    poruke = msgs.rows.map((m) => ({
      id: Number(m.id),
      posiljalac_id: Number(m.posiljalac_id),
      primalac_id: Number(m.primalac_id),
      vrsta: m.vrsta,
      sadrzaj_tekst: m.sadrzaj_tekst,
      media_url: m.media_url,
      procitano: Number(m.procitano),
      poslato_at: m.poslato_at,
      avatar: m.posiljalac_avatar || DEFAULT_AVATAR,
    }));
  }

  return {
    meId: userId,
    razgovori,
    activePeer: { id: first.peer_id, korisnicki_id: first.korisnicki_id, nadimak: first.nadimak, avatar: first.avatar },
    poruke,
  };
}

function injectInboxState(html, state) {
  const safeJson = JSON.stringify(state).replace(/</g, "\\u003c");
  const scriptTag = `<script id="inbox-ssr-data" type="application/json">${safeJson}</script>`;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${scriptTag}\n</body>`);
  }
  return `${html}\n${scriptTag}`;
}

let lastPresenceCleanupAt = 0;

async function buildRoomMembers(slug) {
  const [users, guests] = await Promise.all([
    turso.execute({
      sql: `
        SELECT k.id, k.ime, k.nadimak, k.korisnicki_id, k.avatar_url, k.uloga,
               CASE WHEN sp.vidjen_at >= datetime('now', '-60 seconds') THEN 1 ELSE 0 END AS aktivan_u_sobi
        FROM soba_prisustvo sp
        JOIN korisnici k ON k.id = sp.korisnik_id
        WHERE sp.soba_slug = ? AND k.aktivan = 1
        ORDER BY aktivan_u_sobi DESC, CASE k.uloga WHEN 'admin' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, k.nadimak ASC
      `,
      args: [slug],
    }),
    turso.execute({
      sql: `
        SELECT guest_id, nadimak,
               CASE WHEN vidjen_at >= datetime('now', '-60 seconds') THEN 1 ELSE 0 END AS aktivan_u_sobi
        FROM soba_gosti_prisustvo
        WHERE soba_slug = ?
          AND vidjen_at >= datetime('now', '-5 minutes')
        ORDER BY aktivan_u_sobi DESC, nadimak ASC
      `,
      args: [slug],
    }),
  ]);

  return [
    ...users.rows.map((c) => ({
      id: Number(c.id), korisnicki_id: c.korisnicki_id || String(c.id), ime: c.ime, nadimak: c.nadimak,
      avatar: c.avatar_url || DEFAULT_AVATAR, uloga: c.uloga,
      je_gost: false, aktivan_u_sobi: Boolean(Number(c.aktivan_u_sobi)),
    })),
    ...guests.rows.map((g) => ({
      id: null, guest_id: g.guest_id, ime: "Gost", nadimak: g.nadimak,
      avatar: GUEST_AVATAR, uloga: "gost", je_gost: true,
      aktivan_u_sobi: Boolean(Number(g.aktivan_u_sobi)),
    })),
  ];
}

async function buildRoomState(slug, req, res, preloadedUser = undefined) {
  const sobaRes = await turso.execute({
    sql: "SELECT slug, naziv, opis FROM sobe WHERE slug = ? AND aktivan = 1 LIMIT 1",
    args: [slug],
  });
  if (sobaRes.rows.length === 0) return null;

  const me = preloadedUser !== undefined ? preloadedUser : await getSessionUser(req);
  if (await isPrivateRoom(slug)) {
    if (!me || !(await isPrivateRoomMember(slug, me.id))) return null;
  }
  let guest = null;

  let refererPath = "";
  try {
    refererPath = new URL(req.headers.referer || "", "http://localhost").pathname;
  } catch {}

  // Osvežavanje iste sobe ne sme da poništi izbacivanje.
  // Ponovni ulazak sa spiska soba (ili druge stranice) dozvoljava novo pridruživanje.
  const isRefreshingSameRoom = refererPath === `/javne_sobe/${slug}/`;
  let isKicked = false;
  if (me) {
    if (isRefreshingSameRoom) {
      const kicked = await turso.execute({
        sql: "SELECT 1 FROM soba_izbaceni_korisnici WHERE soba_slug = ? AND korisnik_id = ? LIMIT 1",
        args: [slug, me.id],
      });
      isKicked = kicked.rows.length > 0;
    } else {
      await turso.execute({ sql: "DELETE FROM soba_izbaceni_korisnici WHERE soba_slug = ? AND korisnik_id = ?", args: [slug, me.id] });
    }
  } else {
    // Gost se prepoznaje samo ako već ima važeći guest cookie.
    // Samo otvaranje sobe nikada ne sme da napravi novu gostujuću sesiju.
    const cookies = parseCookies(req);
    const existingGuest = verifySession(cookies[GUEST_COOKIE_NAME]);
    // Nova gostujuća sesija nastaje samo pri punom ulasku u sobu,
    // nikada tokom pozadinskog poll zahteva.
    guest = existingGuest?.gid
      ? {
          guestId: String(existingGuest.gid),
          nadimak: String(existingGuest.gnick || `Gost_${String(existingGuest.gid).slice(0, 4)}`),
        }
      : getOrCreateGuest(req, res);
    if (isRefreshingSameRoom) {
      const kicked = await turso.execute({
        sql: "SELECT 1 FROM soba_izbaceni_gosti WHERE soba_slug = ? AND guest_id = ? LIMIT 1",
        args: [slug, guest.guestId],
      });
      isKicked = kicked.rows.length > 0;
    } else {
      await turso.execute({ sql: "DELETE FROM soba_izbaceni_gosti WHERE soba_slug = ? AND guest_id = ?", args: [slug, guest.guestId] });
    }
  }

  const presencePromise = isKicked || (!me && !guest)
    ? Promise.resolve()
    : me
      ? turso.execute({
        sql: `
          INSERT INTO soba_prisustvo (soba_slug, korisnik_id, vidjen_at)
          VALUES (?, ?, datetime('now'))
          ON CONFLICT(soba_slug, korisnik_id) DO UPDATE SET vidjen_at = datetime('now')
        `,
        args: [slug, me.id],
      })
      : turso.execute({
          sql: `
            INSERT INTO soba_gosti_prisustvo (soba_slug, guest_id, nadimak, vidjen_at)
            VALUES (?, ?, ?, datetime('now'))
            ON CONFLICT(soba_slug, guest_id) DO UPDATE SET nadimak = excluded.nadimak, vidjen_at = datetime('now')
          `,
          args: [slug, guest.guestId, guest.nadimak],
        });

  const now = Date.now();
  if (now - lastPresenceCleanupAt > 60_000) {
    lastPresenceCleanupAt = now;
    await Promise.all([
      presencePromise,
      turso.execute({ sql: "DELETE FROM soba_prisustvo WHERE soba_slug = ? AND vidjen_at < datetime('now', '-5 minutes')", args: [slug] }),
      turso.execute({ sql: "DELETE FROM soba_gosti_prisustvo WHERE soba_slug = ? AND vidjen_at < datetime('now', '-5 minutes')", args: [slug] }),
    ]);
  } else {
    await presencePromise;
  }

  const [msgs, clanoviRows, gostiRows] = await Promise.all([
    turso.execute({
      sql: `
        SELECT p.id, p.posiljalac_id, p.guest_id, p.guest_nadimak, p.vrsta, p.sadrzaj_tekst, p.media_url, p.poslato_at,
               k.nadimak, k.korisnicki_id, k.avatar_url, k.uloga
        FROM soba_poruke_v2 p
        LEFT JOIN korisnici k ON k.id = p.posiljalac_id
        WHERE p.soba_slug = ?
        ORDER BY p.id DESC
        LIMIT 120
      `,
      args: [slug],
    }),
    turso.execute({
      sql: `
        SELECT k.id, k.ime, k.nadimak, k.korisnicki_id, k.avatar_url, k.uloga,
               CASE WHEN sp.vidjen_at >= datetime('now', '-60 seconds') THEN 1 ELSE 0 END AS aktivan_u_sobi
        FROM soba_prisustvo sp
        JOIN korisnici k ON k.id = sp.korisnik_id
        WHERE sp.soba_slug = ? AND k.aktivan = 1
        ORDER BY aktivan_u_sobi DESC, CASE k.uloga WHEN 'admin' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, k.nadimak ASC
      `,
      args: [slug],
    }),
    turso.execute({
      sql: `
        SELECT guest_id, nadimak,
               CASE WHEN vidjen_at >= datetime('now', '-60 seconds') THEN 1 ELSE 0 END AS aktivan_u_sobi
        FROM soba_gosti_prisustvo
        WHERE soba_slug = ?
          AND vidjen_at >= datetime('now', '-5 minutes')
        ORDER BY aktivan_u_sobi DESC, nadimak ASC
      `,
      args: [slug],
    }),
  ]);

  if (me && msgs.rows.length) {
    const lastReadId = Math.max(...msgs.rows.map((m) => Number(m.id) || 0));
    await turso.execute({
      sql: `INSERT INTO soba_poruke_procitano (soba_slug, korisnik_id, last_message_id)
            VALUES (?, ?, ?)
            ON CONFLICT(soba_slug, korisnik_id) DO UPDATE SET
              last_message_id = MAX(last_message_id, excluded.last_message_id),
              updated_at = datetime('now')`,
      args: [slug, me.id, lastReadId],
    });
  }

  const clanovi = [
    ...clanoviRows.rows.map((c) => ({
      id: Number(c.id),
      ime: c.ime,
      nadimak: c.nadimak,
      korisnicki_id: c.korisnicki_id || String(c.id),
      avatar: c.avatar_url || DEFAULT_AVATAR,
      uloga: c.uloga,
      je_gost: false,
      aktivan_u_sobi: Boolean(Number(c.aktivan_u_sobi)),
    })),
    ...gostiRows.rows.map((g) => ({
      id: null,
      guest_id: g.guest_id,
      ime: "Gost",
      nadimak: g.nadimak,
      avatar: GUEST_AVATAR,
      uloga: "gost",
      je_gost: true,
      aktivan_u_sobi: Boolean(Number(g.aktivan_u_sobi)),
    })),
  ];

  return {
    ok: true,
    me: me ? { id: me.id, uloga: me.uloga, nadimak: me.nadimak, can_moderate: await canModerateRoom(me, slug) } : null,
    guest: guest ? { guest_id: guest.guestId, nadimak: guest.nadimak } : null,
    soba: sobaRes.rows[0],
    poruke: msgs.rows.reverse().map((m) => ({
      id: Number(m.id),
      posiljalac_id: Number(m.posiljalac_id),
      nadimak: m.nadimak || m.guest_nadimak || "Gost",
      korisnicki_id: m.korisnicki_id || (m.posiljalac_id ? String(m.posiljalac_id) : null),
      avatar: m.avatar_url || DEFAULT_AVATAR,
      uloga: m.uloga || "gost",
      je_gost: !m.posiljalac_id,
      guest_id: m.guest_id || null,
      vrsta: m.vrsta,
      sadrzaj_tekst: m.sadrzaj_tekst,
      media_url: m.media_url,
      poslato_at: m.poslato_at,
    })),
    clanovi,
  };
}

function injectRoomState(html, state) {
  const safeJson = JSON.stringify(state).replace(/</g, "\\u003c");
  const scriptTag = `<script id="room-ssr-data" type="application/json">${safeJson}</script>`;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${scriptTag}\n</body>`);
  }
  return `${html}\n${scriptTag}`;
}

async function initDb() {
  await turso.execute(`
    CREATE TABLE IF NOT EXISTS korisnici (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ime TEXT NOT NULL,
      nadimak TEXT NOT NULL UNIQUE,
      datum_rodjenja TEXT NOT NULL,
      sifra_hash TEXT NOT NULL,
      avatar_url TEXT,
      korisnicki_id TEXT,
      uloga TEXT NOT NULL DEFAULT 'korisnik' CHECK (uloga IN ('korisnik', 'moderator', 'admin')),
      aktivan INTEGER NOT NULL DEFAULT 1,
      suspendovan_do TEXT,
      opomene INTEGER NOT NULL DEFAULT 0,
      kreirano_at TEXT NOT NULL DEFAULT (datetime('now')),
      poslednja_prijava TEXT
    )
  `);

  try { await turso.execute("ALTER TABLE korisnici ADD COLUMN avatar_url TEXT"); } catch {}
  try { await turso.execute("ALTER TABLE korisnici ADD COLUMN korisnicki_id TEXT"); } catch {}
  await turso.execute("UPDATE korisnici SET korisnicki_id = CAST(100000 + id AS TEXT) WHERE korisnicki_id IS NULL OR korisnicki_id = ''");
  await turso.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_korisnici_korisnicki_id ON korisnici(korisnicki_id)");
  try { await turso.execute("ALTER TABLE korisnici ADD COLUMN suspendovan_do TEXT"); } catch {}
  try { await turso.execute("ALTER TABLE korisnici ADD COLUMN opomene INTEGER NOT NULL DEFAULT 0"); } catch {}


  await turso.execute(`
    CREATE TABLE IF NOT EXISTS razgovori (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      korisnik_1_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      korisnik_2_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      kreirano_at TEXT NOT NULL DEFAULT (datetime('now')),
      poslednja_poruka_at TEXT,
      CHECK (korisnik_1_id < korisnik_2_id),
      UNIQUE (korisnik_1_id, korisnik_2_id)
    )
  `);

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS privatne_poruke (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      razgovor_id INTEGER NOT NULL REFERENCES razgovori(id) ON DELETE CASCADE,
      posiljalac_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      primalac_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      vrsta TEXT NOT NULL DEFAULT 'tekst' CHECK (vrsta IN ('tekst', 'audio', 'video', 'nalepnica')),
      sadrzaj_tekst TEXT,
      media_url TEXT,
      trajanje_sek INTEGER,
      procitano INTEGER NOT NULL DEFAULT 0,
      poslato_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS sobe (
      slug TEXT PRIMARY KEY,
      naziv TEXT NOT NULL,
      opis TEXT,
      aktivan INTEGER NOT NULL DEFAULT 1
    )
  `);

  await turso.execute(`
    INSERT OR IGNORE INTO sobe (slug, naziv, opis) VALUES
      ('glavna', 'Glavna soba', 'Glavni javni čet za druženje i ćaskanje'),
      ('muzika', 'Muzika', 'Preporuke, plejliste i priča o muzici'),
      ('igre', 'Igre', 'Gejming, turniri i timovi'),
      ('nocna', 'Noćna smena', 'Za one koji su budni kasno')
  `);

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS privatne_sobe (
      slug TEXT PRIMARY KEY,
      naziv TEXT NOT NULL,
      sifra_hash TEXT NOT NULL,
      vlasnik_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      kreirano_at TEXT NOT NULL DEFAULT (datetime('now')),
      aktivna INTEGER NOT NULL DEFAULT 1
    )
  `);

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS privatne_sobe_clanovi (
      soba_slug TEXT NOT NULL REFERENCES privatne_sobe(slug) ON DELETE CASCADE,
      korisnik_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      pridruzen_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (soba_slug, korisnik_id)
    )
  `);

  await turso.execute("CREATE INDEX IF NOT EXISTS idx_privatne_sobe_vlasnik ON privatne_sobe (vlasnik_id, kreirano_at)");
  await turso.execute("CREATE INDEX IF NOT EXISTS idx_privatne_sobe_clanovi_user ON privatne_sobe_clanovi (korisnik_id, soba_slug)");

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS soba_moderatori (
      soba_slug TEXT NOT NULL REFERENCES sobe(slug) ON DELETE CASCADE,
      korisnik_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      PRIMARY KEY (soba_slug, korisnik_id)
    )
  `);

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS soba_poruke (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      soba_slug TEXT NOT NULL REFERENCES sobe(slug) ON DELETE CASCADE,
      posiljalac_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      vrsta TEXT NOT NULL DEFAULT 'tekst' CHECK (vrsta IN ('tekst', 'audio', 'video', 'nalepnica')),
      sadrzaj_tekst TEXT,
      media_url TEXT,
      poslato_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Nova verzija podržava poruke gostiju bez registrovanog korisničkog ID-a.
  await turso.execute(`
    CREATE TABLE IF NOT EXISTS soba_poruke_v2 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      soba_slug TEXT NOT NULL REFERENCES sobe(slug) ON DELETE CASCADE,
      posiljalac_id INTEGER REFERENCES korisnici(id) ON DELETE SET NULL,
      guest_id TEXT,
      guest_nadimak TEXT,
      vrsta TEXT NOT NULL DEFAULT 'tekst' CHECK (vrsta IN ('tekst', 'audio', 'video', 'nalepnica')),
      sadrzaj_tekst TEXT,
      media_url TEXT,
      poslato_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await turso.execute(`
    INSERT OR IGNORE INTO soba_poruke_v2
      (id, soba_slug, posiljalac_id, vrsta, sadrzaj_tekst, media_url, poslato_at)
    SELECT id, soba_slug, posiljalac_id, vrsta, sadrzaj_tekst, media_url, poslato_at
    FROM soba_poruke
  `);

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS soba_poruke_procitano (
      soba_slug TEXT NOT NULL REFERENCES sobe(slug) ON DELETE CASCADE,
      korisnik_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      last_message_id INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (soba_slug, korisnik_id)
    )
  `);

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS soba_prisustvo (
      soba_slug TEXT NOT NULL REFERENCES sobe(slug) ON DELETE CASCADE,
      korisnik_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      vidjen_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (soba_slug, korisnik_id)
    )
  `);

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS soba_gosti_prisustvo (
      soba_slug TEXT NOT NULL REFERENCES sobe(slug) ON DELETE CASCADE,
      guest_id TEXT NOT NULL,
      nadimak TEXT NOT NULL,
      vidjen_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (soba_slug, guest_id)
    )
  `);

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS soba_izbaceni_korisnici (
      soba_slug TEXT NOT NULL,
      korisnik_id INTEGER NOT NULL,
      izbacen_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (soba_slug, korisnik_id)
    )
  `);

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS soba_izbaceni_gosti (
      soba_slug TEXT NOT NULL,
      guest_id TEXT NOT NULL,
      izbacen_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (soba_slug, guest_id)
    )
  `);

  await turso.execute("CREATE INDEX IF NOT EXISTS idx_soba_poruke_v2_slug_id ON soba_poruke_v2 (soba_slug, id)");
  await turso.execute("CREATE INDEX IF NOT EXISTS idx_soba_prisustvo_slug_seen ON soba_prisustvo (soba_slug, vidjen_at)");
  await turso.execute("CREATE INDEX IF NOT EXISTS idx_soba_gosti_slug_seen ON soba_gosti_prisustvo (soba_slug, vidjen_at)");
  await turso.execute("CREATE INDEX IF NOT EXISTS idx_priv_poruke_razgovor_id ON privatne_poruke (razgovor_id, id)");
  await turso.execute("CREATE INDEX IF NOT EXISTS idx_razgovori_korisnici ON razgovori (korisnik_1_id, korisnik_2_id)");

  await turso.execute(`
    CREATE TABLE IF NOT EXISTS prijave (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      poruka_id INTEGER,
      soba_slug TEXT,
      prijavio_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      prijavljeni_id INTEGER NOT NULL REFERENCES korisnici(id) ON DELETE CASCADE,
      razlog TEXT NOT NULL,
      sadrzaj_snapshot TEXT,
      status TEXT NOT NULL DEFAULT 'otvorena' CHECK (status IN ('otvorena', 'opomena', 'suspendovan', 'obrisan', 'odbacena')),
      resio_id INTEGER REFERENCES korisnici(id) ON DELETE SET NULL,
      napomena_admina TEXT,
      kreirano_at TEXT NOT NULL DEFAULT (datetime('now')),
      reseno_at TEXT
    )
  `);
}

async function renderRoomPage(req, res, next) {
  try {
    const slug = sanitizeSlug(req.params.slug);
    if (!slug) return next();

    const sessionUser = await getSessionUser(req).catch(() => null);
    if (await isPrivateRoom(slug)) {
      if (!sessionUser) return res.redirect(302, "/javne_sobe/privatne_sobe/pridruzi_se/");
      const allowed = await isPrivateRoomMember(slug, sessionUser.id);
      if (!allowed) return res.redirect(302, "/javne_sobe/privatne_sobe/pridruzi_se/");
    }

    const roomPath = path.join(__dirname, "javne_sobe", slug, "index.html");
    const fallbackPath = path.join(__dirname, "javne_sobe", "glavna", "index.html");
    let rawHtml;
    try {
      rawHtml = await fs.readFile(roomPath, "utf8");
    } catch (fileError) {
      if (fileError?.code !== "ENOENT") throw fileError;
      rawHtml = await fs.readFile(fallbackPath, "utf8");
    }
    const resolvedUser = sessionUser;

    // HTML se šalje odmah; poruke i članovi se učitavaju kroz API nakon prikaza stranice.
    const htmlWithSlug = rawHtml.replace(/data-soba="[^"]*"/, `data-soba="${escapeHtml(slug)}"`);
    const withNav = injectNavUser(htmlWithSlug, resolvedUser);

    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Room-Ssr", "0");
    res.type("html").send(injectRoomState(withNav, { ok: false, slug, poruke: [], clanovi: [] }));
  } catch (err) {
    if (err?.code === "ENOENT") return next();
    next(err);
  }
}

app.get("/moje_poruke/", async (req, res, next) => {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.redirect("/prijavi_se/");

    const fullPath = path.join(__dirname, "moje_poruke", "index.html");
    const [rawHtml, initialState] = await Promise.all([
      fs.readFile(fullPath, "utf8"),
      buildInboxInitialState(user.id),
    ]);

    res.setHeader("Cache-Control", "no-store");
    const withNav = injectNavUser(rawHtml, user);
    res.type("html").send(injectInboxState(withNav, initialState));
  } catch (err) {
    if (err?.code === "ENOENT") return next();
    next(err);
  }
});

app.get("/zahtevi-za-prijavu/", async (req, res, next) => {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.redirect("/prijavi_se/");
    if (!["admin", "moderator"].includes(user.uloga)) return res.redirect("/");

    const fullPath = path.join(__dirname, "zahtevi-za-prijavu", "index.html");
    const rawHtml = await fs.readFile(fullPath, "utf8");
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(injectNavUser(rawHtml, user));
  } catch (err) {
    if (err?.code === "ENOENT") return next();
    next(err);
  }
});

const PAGE_ROUTES = [
  ["/", "index.html"],
  ["/javne_sobe/", "javne_sobe/index.html"],
  ["/pravila/", "pravila/index.html"],
  ["/prijavi_se/", "prijavi_se/index.html"],
  ["/registruj_se/", "registruj_se/index.html"],
  ["/podesavanja/", "podesavanja/index.html"],
];

for (const [route, relFile] of PAGE_ROUTES) {
  app.get(route, async (req, res, next) => {
    try {
      const fullPath = path.join(__dirname, relFile);
      const [rawHtml, user] = await Promise.all([fs.readFile(fullPath, "utf8"), getSessionUser(req)]);
      if (route === "/podesavanja/" && !user) return res.redirect("/prijavi_se/");
      res.setHeader("Cache-Control", "no-store");
      res.type("html").send(injectNavUser(rawHtml, user));
    } catch (err) {
      if (err?.code === "ENOENT") return next();
      next(err);
    }
  });
}

app.get("/javne_sobe/nova_privatna_soba/", (req, res) =>
  res.sendFile(path.join(__dirname, "javne_sobe", "nova_privatna_soba", "index.html"))
);
app.get("/javne_sobe/privatne_sobe/", (req, res) =>
  res.sendFile(path.join(__dirname, "javne_sobe", "privatne_sobe", "index.html"))
);
app.get("/javne_sobe/privatne_sobe/pridruzi_se/", (req, res) =>
  res.sendFile(path.join(__dirname, "javne_sobe", "privatne_sobe", "pridruzi_se", "index.html"))
);

app.get("/sobe/:slug/", renderRoomPage);
app.get("/javne_sobe/:slug/", renderRoomPage);

app.use(express.static(__dirname));

app.post("/api/gost/ulazak", async (req, res) => {
  try {
    const nadimak = String(req.body?.nadimak || "").trim().replace(/\s+/g, " ");
    if (nadimak.length < 2 || nadimak.length > 24) {
      return res.status(400).json({ ok: false, error: "Nadimak mora imati od 2 do 24 karaktera." });
    }
    if (/[<>\u0000-\u001f]/.test(nadimak)) {
      return res.status(400).json({ ok: false, error: "Nadimak sadrži nedozvoljene znakove." });
    }

    const [me, rooms] = await Promise.all([
      getSessionUser(req),
      turso.execute({
        sql: `SELECT s.slug
              FROM sobe s
              WHERE s.aktivan = 1
                AND NOT EXISTS (
                  SELECT 1 FROM privatne_sobe p
                  WHERE p.slug = s.slug AND p.aktivna = 1
                )`,
        args: [],
      }),
    ]);

    if (me) {
      return res.status(400).json({ ok: false, error: "Već si prijavljen. U sobe ulaziš sa svojim nalogom." });
    }
    if (!rooms.rows.length) {
      return res.status(503).json({ ok: false, error: "Trenutno nema dostupnih javnih soba." });
    }

    const room = rooms.rows[crypto.randomInt(rooms.rows.length)];
    const guestId = crypto.randomBytes(6).toString("hex");
    const token = signSession({
      gid: guestId,
      gnick: nadimak,
      exp: Date.now() + GUEST_MAX_AGE_SEC * 1000,
    });
    const secure = isHttpsRequest(req) ? "; Secure" : "";
    res.setHeader(
      "Set-Cookie",
      `${GUEST_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${GUEST_MAX_AGE_SEC}${secure}`
    );
    return res.json({ ok: true, url: `/javne_sobe/${encodeURIComponent(room.slug)}/`, nadimak });
  } catch (err) {
    console.error("Guest entry error:", err);
    return res.status(500).json({ ok: false, error: "Nije moguće ući u sobu. Pokušaj ponovo." });
  }
});

app.post("/api/register", async (req, res) => {
  try {
    const ime = String(req.body.ime || "").trim();
    const nadimak = String(req.body.nadimak || "").trim();
    const sifra = String(req.body.sifra || "");
    const datumRodjenja = buildBirthDate(req.body.dan, req.body.mesec, req.body.godina);
    if (!ime || !nadimak || !sifra || !datumRodjenja) return res.status(400).json({ ok: false, error: "Popuni sva polja ispravno." });
    if (nadimak.length < 2 || nadimak.length > 30) return res.status(400).json({ ok: false, error: "Nadimak mora imati 2–30 karaktera." });
    if (sifra.length < 6) return res.status(400).json({ ok: false, error: "Šifra mora imati bar 6 karaktera." });

    const exists = await turso.execute({ sql: "SELECT id FROM korisnici WHERE lower(nadimak) = lower(?) LIMIT 1", args: [nadimak] });
    if (exists.rows.length > 0) return res.status(409).json({ ok: false, error: "Taj nadimak je već zauzet." });

    const inserted = await turso.execute({
      sql: "INSERT INTO korisnici (ime, nadimak, datum_rodjenja, sifra_hash, avatar_url) VALUES (?, ?, ?, ?, ?)",
      args: [ime, nadimak, datumRodjenja, hashPassword(sifra), DEFAULT_AVATAR],
    });
    const newId = Number(inserted.lastInsertRowid);
    await turso.execute({ sql: "UPDATE korisnici SET korisnicki_id = CAST(100000 + id AS TEXT) WHERE id = ?", args: [newId] });
    setSessionCookie(req, res, newId);
    return res.status(201).json({ ok: true, id: newId, nadimak });
  } catch (err) {
    console.error("Register error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const nadimak = String(req.body.nadimak || "").trim();
    const sifra = String(req.body.sifra || "");
    if (!nadimak || !sifra) return res.status(400).json({ ok: false, error: "Unesi nadimak (ili ID) i šifru." });

    const isNumericId = /^\d+$/.test(nadimak);
    const found = await turso.execute({
      sql: isNumericId
        ? "SELECT id, ime, nadimak, korisnicki_id, sifra_hash, uloga, aktivan, avatar_url, suspendovan_do FROM korisnici WHERE korisnicki_id = ? OR id = ? ORDER BY CASE WHEN korisnicki_id = ? THEN 0 ELSE 1 END LIMIT 1"
        : "SELECT id, ime, nadimak, sifra_hash, uloga, aktivan, avatar_url, suspendovan_do FROM korisnici WHERE lower(nadimak) = lower(?) LIMIT 1",
      args: isNumericId ? [nadimak, Number(nadimak), nadimak] : [nadimak],
    });
    if (found.rows.length === 0) return res.status(401).json({ ok: false, error: "Pogrešan nadimak ili šifra." });

    const user = found.rows[0];
    if (!Number(user.aktivan)) return res.status(403).json({ ok: false, error: "Nalog nije aktivan." });
    if (isSuspendedUntil(user.suspendovan_do)) {
      return res.status(403).json({ ok: false, error: `Nalog je suspendovan do ${user.suspendovan_do}.` });
    }
    if (!verifyPassword(sifra, user.sifra_hash)) return res.status(401).json({ ok: false, error: "Pogrešan nadimak ili šifra." });

    await turso.execute({ sql: "UPDATE korisnici SET poslednja_prijava = datetime('now') WHERE id = ?", args: [user.id] });
    setSessionCookie(req, res, user.id);
    return res.json({
      ok: true,
      user: { id: Number(user.id), korisnicki_id: user.korisnicki_id || String(user.id), ime: user.ime, nadimak: user.nadimak, uloga: user.uloga, avatar: user.avatar_url || DEFAULT_AVATAR },
    });
  } catch (err) {
    console.error("Login error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.get("/api/me", async (req, res) => {
  try {
    const user = await getSessionUser(req);
    return res.json({ ok: true, user: user || null });
  } catch (err) {
    console.error("Me error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.get("/api/obavestenja", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Nisi prijavljen." });

    // Prilikom prvog korišćenja postavi početno stanje na poslednju postojeću poruku,
    // kako stare poruke ne bi izgledale kao nove notifikacije.
    await turso.execute({
      sql: `INSERT OR IGNORE INTO soba_poruke_procitano (soba_slug, korisnik_id, last_message_id)
            SELECT s.slug, ?, COALESCE((SELECT MAX(p.id) FROM soba_poruke_v2 p WHERE p.soba_slug = s.slug), 0)
            FROM sobe s
            WHERE s.aktivan = 1
              AND (
                NOT EXISTS (SELECT 1 FROM privatne_sobe ps WHERE ps.slug = s.slug)
                OR EXISTS (
                  SELECT 1 FROM privatne_sobe_clanovi pc
                  WHERE pc.soba_slug = s.slug AND pc.korisnik_id = ?
                )
              )`,
      args: [me.id, me.id],
    });

    const [privateRows, roomRows, reportRows] = await Promise.all([
      turso.execute({
        sql: "SELECT COUNT(*) AS total FROM privatne_poruke WHERE primalac_id = ? AND procitano = 0",
        args: [me.id],
      }),
      turso.execute({
        sql: `SELECT COUNT(*) AS total
              FROM soba_poruke_v2 p
              JOIN sobe s ON s.slug = p.soba_slug AND s.aktivan = 1
              LEFT JOIN soba_poruke_procitano sp
                ON sp.soba_slug = p.soba_slug AND sp.korisnik_id = ?
              WHERE (p.posiljalac_id IS NULL OR p.posiljalac_id != ?)
                AND p.id > COALESCE(sp.last_message_id, 0)
                AND (
                  NOT EXISTS (SELECT 1 FROM privatne_sobe ps WHERE ps.slug = p.soba_slug)
                  OR EXISTS (
                    SELECT 1 FROM privatne_sobe_clanovi pc
                    WHERE pc.soba_slug = p.soba_slug AND pc.korisnik_id = ?
                  )
                )`,
        args: [me.id, me.id, me.id],
      }),
      ["admin", "moderator"].includes(me.uloga)
        ? (me.uloga === "admin"
            ? turso.execute({ sql: "SELECT COUNT(*) AS total FROM prijave WHERE status = 'otvorena'", args: [] })
            : turso.execute({
                sql: `SELECT COUNT(*) AS total
                      FROM prijave pr
                      JOIN soba_moderatori sm ON sm.soba_slug = pr.soba_slug
                      WHERE sm.korisnik_id = ? AND pr.status = 'otvorena'`,
                args: [me.id],
              }))
        : Promise.resolve({ rows: [{ total: 0 }] }),
    ]);

    return res.json({
      ok: true,
      privatne_poruke: Number(privateRows.rows[0]?.total || 0),
      sobe: Number(roomRows.rows[0]?.total || 0),
      zahtevi: Number(reportRows.rows[0]?.total || 0),
    });
  } catch (err) {
    console.error("Notifications error:", err);
    return res.status(500).json({ ok: false, error: "Ne mogu da učitam obaveštenja." });
  }
});



app.get("/api/razgovori", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Nisi prijavljen." });
    const rows = await turso.execute({
      sql: "SELECT r.id AS razgovor_id, CASE WHEN r.korisnik_1_id = ? THEN r.korisnik_2_id ELSE r.korisnik_1_id END AS peer_id, k.nadimak, k.korisnicki_id, k.avatar_url, (SELECT p.vrsta || ':' || COALESCE(p.sadrzaj_tekst, '') FROM privatne_poruke p WHERE p.razgovor_id = r.id ORDER BY p.id DESC LIMIT 1) AS poslednja_raw, r.poslednja_poruka_at FROM razgovori r JOIN korisnici k ON k.id = CASE WHEN r.korisnik_1_id = ? THEN r.korisnik_2_id ELSE r.korisnik_1_id END WHERE r.korisnik_1_id = ? OR r.korisnik_2_id = ? ORDER BY COALESCE(r.poslednja_poruka_at, r.kreirano_at) DESC, r.id DESC",
      args: [me.id, me.id, me.id, me.id]
    });
    return res.json({ ok: true, razgovori: rows.rows.map(r => ({
      peer_id: Number(r.peer_id), korisnicki_id: r.korisnicki_id || String(r.peer_id), nadimak: r.nadimak,
      avatar: r.avatar_url || DEFAULT_AVATAR,
      poslednja_raw: r.poslednja_raw || "", poslednja_poruka_at: r.poslednja_poruka_at
    })) });
  } catch (err) {
    console.error("Conversations list error:", err);
    return res.status(500).json({ ok: false, error: "Ne mogu da učitam razgovore." });
  }
});

app.get("/api/kontakti/trazi", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Nisi prijavljen." });
    const q = String(req.query.q || "").trim().slice(0, 60);
    if (!q) return res.status(400).json({ ok: false, error: "Unesi nadimak ili ID." });
    const numeric = /^\d+$/.test(q);
    const found = await turso.execute({
      sql: numeric ? "SELECT id, korisnicki_id, nadimak, avatar_url FROM korisnici WHERE (korisnicki_id = ? OR id = ?) AND aktivan = 1 LIMIT 1" : "SELECT id, korisnicki_id, nadimak, avatar_url FROM korisnici WHERE lower(nadimak) = lower(?) AND aktivan = 1 LIMIT 1",
      args: numeric ? [q, Number(q)] : [q]
    });
    if (!found.rows.length || Number(found.rows[0].id) === me.id) return res.status(404).json({ ok: false, error: "Korisnik nije pronađen." });
    const peer = found.rows[0];
    return res.json({ ok: true, peer: { id: Number(peer.id), korisnicki_id: peer.korisnicki_id || String(peer.id), nadimak: peer.nadimak, avatar: peer.avatar_url || DEFAULT_AVATAR } });
  } catch (err) {
    console.error("Contact lookup error:", err);
    return res.status(500).json({ ok: false, error: "Greška u pretrazi." });
  }
});

app.get("/api/poruke/:peerId", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Nisi prijavljen." });
    const peerId = Number(req.params.peerId);
    if (!Number.isSafeInteger(peerId) || peerId <= 0 || peerId === me.id) return res.status(400).json({ ok: false, error: "Neispravan sagovornik." });
    const peer = await turso.execute({ sql: "SELECT id FROM korisnici WHERE id = ? AND aktivan = 1 LIMIT 1", args: [peerId] });
    if (!peer.rows.length) return res.status(404).json({ ok: false, error: "Korisnik ne postoji." });
    const pair = normalizePair(me.id, peerId);
    await turso.execute({ sql: "INSERT OR IGNORE INTO razgovori (korisnik_1_id, korisnik_2_id) VALUES (?, ?)", args: pair });
    const conv = await turso.execute({ sql: "SELECT id FROM razgovori WHERE korisnik_1_id = ? AND korisnik_2_id = ? LIMIT 1", args: pair });
    const conversationId = Number(conv.rows[0].id);
    const hasAfter = Object.prototype.hasOwnProperty.call(req.query, "after");
    const afterId = Number(req.query.after);
    const validAfter = hasAfter && Number.isSafeInteger(afterId) && afterId >= 0;
    const result = await Promise.all([
      turso.execute({
        sql: validAfter
          ? "SELECT p.id, p.posiljalac_id, p.primalac_id, p.vrsta, p.sadrzaj_tekst, p.media_url, p.procitano, p.poslato_at, k.avatar_url AS posiljalac_avatar FROM privatne_poruke p JOIN korisnici k ON k.id = p.posiljalac_id WHERE p.razgovor_id = ? AND p.id > ? ORDER BY p.id ASC LIMIT 100"
          : "SELECT p.id, p.posiljalac_id, p.primalac_id, p.vrsta, p.sadrzaj_tekst, p.media_url, p.procitano, p.poslato_at, k.avatar_url AS posiljalac_avatar FROM privatne_poruke p JOIN korisnici k ON k.id = p.posiljalac_id WHERE p.razgovor_id = ? ORDER BY p.id DESC LIMIT 200",
        args: validAfter ? [conversationId, afterId] : [conversationId]
      }),
      turso.execute({ sql: "UPDATE privatne_poruke SET procitano = 1 WHERE razgovor_id = ? AND primalac_id = ?", args: [conversationId, me.id] })
    ]);
    return res.json({ ok: true, meId: me.id, poruke: (validAfter ? result[0].rows : result[0].rows.reverse()).map(m => ({
      id: Number(m.id), posiljalac_id: Number(m.posiljalac_id), primalac_id: Number(m.primalac_id),
      vrsta: m.vrsta, sadrzaj_tekst: m.sadrzaj_tekst, media_url: m.media_url,
      procitano: Number(m.procitano), poslato_at: m.poslato_at, avatar: m.posiljalac_avatar || DEFAULT_AVATAR
    })) });
  } catch (err) {
    console.error("Private messages load error:", err);
    return res.status(500).json({ ok: false, error: "Ne mogu da učitam poruke." });
  }
});

app.post("/api/poruke", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Nisi prijavljen." });
    const peerId = Number(req.body.primalac_id);
    if (!Number.isSafeInteger(peerId) || peerId <= 0 || peerId === me.id) return res.status(400).json({ ok: false, error: "Neispravan primalac." });
    const kind = ["tekst", "audio", "video", "nalepnica"].includes(req.body.vrsta) ? req.body.vrsta : "tekst";
    const body = req.body.sadrzaj_tekst ? String(req.body.sadrzaj_tekst).trim().slice(0, 4000) : null;
    const media = req.body.media_url ? String(req.body.media_url).trim() : null;
    if (!body && !media) return res.status(400).json({ ok: false, error: "Poruka je prazna." });
    if (kind !== "tekst" && !media) return res.status(400).json({ ok: false, error: "Nedostaje medij." });
    if (media && !media.startsWith("/uploads/poruke/") && !(kind === "nalepnica" && media.startsWith("https://"))) return res.status(400).json({ ok: false, error: "Neispravna putanja medija." });
    const peer = await turso.execute({ sql: "SELECT id FROM korisnici WHERE id = ? AND aktivan = 1 LIMIT 1", args: [peerId] });
    if (!peer.rows.length) return res.status(404).json({ ok: false, error: "Korisnik ne postoji." });
    const pair = normalizePair(me.id, peerId);
    await turso.execute({ sql: "INSERT OR IGNORE INTO razgovori (korisnik_1_id, korisnik_2_id) VALUES (?, ?)", args: pair });
    const conv = await turso.execute({ sql: "SELECT id FROM razgovori WHERE korisnik_1_id = ? AND korisnik_2_id = ? LIMIT 1", args: pair });
    const conversationId = Number(conv.rows[0].id);
    const inserted = await turso.execute({
      sql: "INSERT INTO privatne_poruke (razgovor_id, posiljalac_id, primalac_id, vrsta, sadrzaj_tekst, media_url) VALUES (?, ?, ?, ?, ?, ?) RETURNING id, poslato_at",
      args: [conversationId, me.id, peerId, kind, body, media]
    });
    await turso.execute({ sql: "UPDATE razgovori SET poslednja_poruka_at = datetime('now') WHERE id = ?", args: [conversationId] });
    return res.status(201).json({ ok: true, id: Number(inserted.rows[0].id), poslato_at: inserted.rows[0].poslato_at });
  } catch (err) {
    console.error("Private message send error:", err);
    return res.status(500).json({ ok: false, error: "Greška pri slanju poruke." });
  }
});

app.delete("/api/poruke/:messageId", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Nisi prijavljen." });
    const messageId = Number(req.params.messageId);
    if (!Number.isSafeInteger(messageId) || messageId <= 0) return res.status(400).json({ ok: false, error: "Neispravna poruka." });
    const deleted = await turso.execute({
      sql: "DELETE FROM privatne_poruke WHERE id = ? AND posiljalac_id = ? RETURNING razgovor_id",
      args: [messageId, me.id],
    });
    if (!deleted.rows.length) return res.status(404).json({ ok: false, error: "Poruka ne postoji ili nije tvoja." });
    const conversationId = Number(deleted.rows[0].razgovor_id);
    await turso.execute({
      sql: "UPDATE razgovori SET poslednja_poruka_at = (SELECT MAX(poslato_at) FROM privatne_poruke WHERE razgovor_id = ?) WHERE id = ?",
      args: [conversationId, conversationId],
    });
    return res.json({ ok: true });
  } catch (err) {
    console.error("Private message delete error:", err);
    return res.status(500).json({ ok: false, error: "Greška pri brisanju poruke." });
  }
});

app.get("/api/privatne-sobe", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Prijavi se da pregledaš privatne sobe." });
    const result = await turso.execute({
      sql: `SELECT p.slug, p.naziv, p.vlasnik_id, p.kreirano_at, c.pridruzen_at
            FROM privatne_sobe_clanovi c
            JOIN privatne_sobe p ON p.slug = c.soba_slug
            WHERE c.korisnik_id = ? AND p.aktivna = 1
            ORDER BY p.kreirano_at DESC`,
      args: [me.id],
    });
    return res.json({ ok: true, sobe: result.rows.map(r => ({
      slug: r.slug, naziv: r.naziv, vlasnik: Number(r.vlasnik_id) === me.id,
      kreirano_at: r.kreirano_at, pridruzen_at: r.pridruzen_at
    })) });
  } catch (err) {
    console.error("Private rooms list error:", err);
    return res.status(500).json({ ok: false, error: "Ne mogu da učitam privatne sobe." });
  }
});

app.post("/api/privatne-sobe", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Moraš biti prijavljen da napraviš privatnu sobu." });
    const naziv = String(req.body.naziv || "").trim().replace(/\s+/g, " ");
    const sifra = String(req.body.sifra || "");
    if (naziv.length < 3 || naziv.length > 40) return res.status(400).json({ ok: false, error: "Ime grupe mora imati 3–40 karaktera." });
    if (sifra.length < 4 || sifra.length > 80) return res.status(400).json({ ok: false, error: "Tajna šifra mora imati 4–80 karaktera." });

    // Proveri da li se ista tajna šifra već koristi u nekoj aktivnoj privatnoj grupi.
    // Hash ima nasumični salt, zato se postojeće šifre proveravaju pomoću verifyPassword.
    const postojeceGrupe = await turso.execute({
      sql: "SELECT sifra_hash FROM privatne_sobe WHERE aktivna = 1",
      args: [],
    });
    const sifraVecPostoji = postojeceGrupe.rows.some(grupa =>
      verifyPassword(sifra, grupa.sifra_hash)
    );
    if (sifraVecPostoji) {
      return res.status(409).json({
        ok: false,
        error: "Ova tajna šifra je već zauzeta. Izaberi neku drugu šifru koja se ne koristi ni u jednoj privatnoj grupi.",
      });
    }

    const slug = "priv-" + crypto.randomBytes(7).toString("hex");
    await turso.execute({
      sql: "INSERT INTO sobe (slug, naziv, opis, aktivan) VALUES (?, ?, 'Privatna grupa', 1)",
      args: [slug, naziv],
    });
    await turso.execute({
      sql: "INSERT INTO privatne_sobe (slug, naziv, sifra_hash, vlasnik_id) VALUES (?, ?, ?, ?)",
      args: [slug, naziv, hashPassword(sifra), me.id],
    });
    await turso.execute({
      sql: "INSERT INTO privatne_sobe_clanovi (soba_slug, korisnik_id) VALUES (?, ?)",
      args: [slug, me.id],
    });
    await turso.execute({
      sql: "INSERT OR IGNORE INTO soba_moderatori (soba_slug, korisnik_id) VALUES (?, ?)",
      args: [slug, me.id],
    });
    return res.status(201).json({ ok: true, soba: { slug, naziv }, url: `/javne_sobe/${slug}/` });
  } catch (err) {
    console.error("Private room create error:", err);
    return res.status(500).json({ ok: false, error: "Greška pri kreiranju privatne grupe." });
  }
});

app.patch("/api/privatne-sobe/:slug", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Prijavi se da izmeniš grupu." });
    const slug = sanitizeSlug(req.params.slug);
    const naziv = String(req.body.naziv || "").trim().replace(/\s+/g, " ");
    const sifra = String(req.body.sifra || "");
    if (naziv.length < 3 || naziv.length > 40) return res.status(400).json({ ok: false, error: "Ime grupe mora imati 3–40 karaktera." });
    if (sifra && (sifra.length < 4 || sifra.length > 80)) return res.status(400).json({ ok: false, error: "Nova šifra mora imati 4–80 karaktera." });
    const roomResult = await turso.execute({ sql: "SELECT slug FROM privatne_sobe WHERE slug = ? AND vlasnik_id = ? AND aktivna = 1", args: [slug, me.id] });
    if (!roomResult.rows.length) return res.status(404).json({ ok: false, error: "Grupa nije pronađena ili nisi njen vlasnik." });
    if (sifra) {
      const existing = await turso.execute({ sql: "SELECT sifra_hash FROM privatne_sobe WHERE aktivna = 1 AND slug <> ?", args: [slug] });
      if (existing.rows.some(room => verifyPassword(sifra, room.sifra_hash))) return res.status(409).json({ ok: false, error: "Ta šifra je već zauzeta. Izaberi drugu." });
      await turso.execute({ sql: "UPDATE privatne_sobe SET naziv = ?, sifra_hash = ? WHERE slug = ? AND vlasnik_id = ?", args: [naziv, hashPassword(sifra), slug, me.id] });
    } else {
      await turso.execute({ sql: "UPDATE privatne_sobe SET naziv = ? WHERE slug = ? AND vlasnik_id = ?", args: [naziv, slug, me.id] });
    }
    await turso.execute({ sql: "UPDATE sobe SET naziv = ? WHERE slug = ?", args: [naziv, slug] });
    return res.json({ ok: true });
  } catch (err) { console.error("Private room update error:", err); return res.status(500).json({ ok: false, error: "Greška pri izmeni privatne grupe." }); }
});

app.delete("/api/privatne-sobe/:slug", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Prijavi se da obrišeš grupu." });
    const slug = sanitizeSlug(req.params.slug);
    const roomResult = await turso.execute({ sql: "SELECT slug FROM privatne_sobe WHERE slug = ? AND vlasnik_id = ?", args: [slug, me.id] });
    if (!roomResult.rows.length) return res.status(404).json({ ok: false, error: "Grupa nije pronađena ili nisi njen vlasnik." });
    await turso.execute({ sql: "DELETE FROM privatne_sobe WHERE slug = ? AND vlasnik_id = ?", args: [slug, me.id] });
    await turso.execute({ sql: "DELETE FROM sobe WHERE slug = ?", args: [slug] });
    await turso.execute({ sql: "DELETE FROM soba_izbaceni_korisnici WHERE soba_slug = ?", args: [slug] });
    await turso.execute({ sql: "DELETE FROM soba_izbaceni_gosti WHERE soba_slug = ?", args: [slug] });
    return res.json({ ok: true });
  } catch (err) { console.error("Private room delete error:", err); return res.status(500).json({ ok: false, error: "Greška pri brisanju privatne grupe." }); }
});
app.post("/api/privatne-sobe/pridruzi-se", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Prijavi se da se pridružiš privatnoj grupi." });
    const sifra = String(req.body.sifra || "");
    if (!sifra || sifra.length > 80) return res.status(400).json({ ok: false, error: "Unesi tajnu šifru grupe." });
    const rooms = await turso.execute({
      sql: "SELECT slug, naziv, sifra_hash FROM privatne_sobe WHERE aktivna = 1",
      args: [],
    });
    const matches = rooms.rows.filter(room => verifyPassword(sifra, room.sifra_hash));
    if (!matches.length) return res.status(404).json({ ok: false, error: "Nije pronađena grupa sa tom šifrom." });
    if (matches.length > 1) return res.status(409).json({ ok: false, error: "Ova šifra se koristi u više grupa. Vlasnici treba da postave različite šifre." });
    const room = matches[0];
    await turso.execute({
      sql: "INSERT OR IGNORE INTO privatne_sobe_clanovi (soba_slug, korisnik_id) VALUES (?, ?)",
      args: [room.slug, me.id],
    });
    return res.json({ ok: true, soba: { slug: room.slug, naziv: room.naziv }, url: `/javne_sobe/${room.slug}/` });
  } catch (err) {
    console.error("Private room join error:", err);
    return res.status(500).json({ ok: false, error: "Greška pri pridruživanju grupi." });
  }
});


app.get("/api/podesavanja", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Prijavi se da otvoriš podešavanja." });
    const row = await turso.execute({
      sql: "SELECT ime, nadimak, korisnicki_id, avatar_url, datum_rodjenja FROM korisnici WHERE id = ? LIMIT 1",
      args: [me.id],
    });
    if (!row.rows.length) return res.status(404).json({ ok: false, error: "Nalog nije pronađen." });
    const u = row.rows[0];
    return res.json({ ok: true, user: { id: me.id, ime: u.ime, nadimak: u.nadimak, korisnicki_id: u.korisnicki_id || String(me.id), avatar: u.avatar_url || DEFAULT_AVATAR, datum_rodjenja: u.datum_rodjenja } });
  } catch (err) {
    console.error("Settings load error:", err);
    return res.status(500).json({ ok: false, error: "Ne mogu da učitam podešavanja." });
  }
});


app.get("/api/podesavanja/provera", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Nisi prijavljen." });
    const nadimak = String(req.query.nadimak || "").trim();
    const korisnickiId = String(req.query.korisnicki_id || "").trim();
    const result = {};
    if (nadimak.length >= 2) {
      const row = await turso.execute({ sql: "SELECT id FROM korisnici WHERE lower(nadimak) = lower(?) AND id <> ? LIMIT 1", args: [nadimak, me.id] });
      result.nadimak = row.rows.length ? "zauzet" : "slobodan";
    }
    if (/^\\d{4,12}$/.test(korisnickiId)) {
      const row = await turso.execute({ sql: "SELECT id FROM korisnici WHERE korisnicki_id = ? AND id <> ? LIMIT 1", args: [korisnickiId, me.id] });
      result.korisnicki_id = row.rows.length ? "zauzet" : "slobodan";
    }
    return res.json({ ok: true, ...result });
  } catch (err) {
    console.error("Settings availability error:", err);
    return res.status(500).json({ ok: false, error: "Provera trenutno nije uspela." });
  }
});

app.put("/api/podesavanja", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Prijavi se da menjaš podešavanja." });
    const ime = String(req.body.ime || "").trim().replace(/\s+/g, " ");
    const nadimak = String(req.body.nadimak || "").trim();
    const korisnickiId = String(req.body.korisnicki_id || "").trim();
    const datumRodjenja = String(req.body.datum_rodjenja || "").trim();
    const trenutnaSifra = String(req.body.trenutna_sifra || "");
    const novaSifra = String(req.body.nova_sifra || "");
    if (!ime || ime.length > 60) return res.status(400).json({ ok: false, error: "Ime mora imati 1–60 karaktera." });
    if (nadimak.length < 2 || nadimak.length > 30) return res.status(400).json({ ok: false, error: "Nadimak mora imati 2–30 karaktera." });
    if (!/^\\d{4,12}$/.test(korisnickiId)) return res.status(400).json({ ok: false, error: "Korisnički ID mora imati 4–12 cifara." });
    const parsedBirthDate = new Date(`${datumRodjenja}T00:00:00Z`);
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(datumRodjenja) || Number.isNaN(parsedBirthDate.getTime()) || parsedBirthDate.toISOString().slice(0, 10) !== datumRodjenja) return res.status(400).json({ ok: false, error: "Unesi ispravan datum rođenja." });
    if (!trenutnaSifra) return res.status(400).json({ ok: false, error: "Unesi trenutnu šifru da potvrdiš izmene." });
    if (novaSifra && novaSifra.length < 6) return res.status(400).json({ ok: false, error: "Nova šifra mora imati najmanje 6 karaktera." });
    const current = await turso.execute({ sql: "SELECT sifra_hash FROM korisnici WHERE id = ? LIMIT 1", args: [me.id] });
    if (!current.rows.length || !verifyPassword(trenutnaSifra, current.rows[0].sifra_hash)) {
      return res.status(403).json({ ok: false, error: "Trenutna šifra nije ispravna." });
    }
    const duplicates = await turso.execute({
      sql: "SELECT id, nadimak, korisnicki_id FROM korisnici WHERE id <> ? AND (lower(nadimak) = lower(?) OR korisnicki_id = ?) LIMIT 1",
      args: [me.id, nadimak, korisnickiId],
    });
    if (duplicates.rows.length) {
      const sameNick = String(duplicates.rows[0].nadimak).toLowerCase() === nadimak.toLowerCase();
      return res.status(409).json({ ok: false, error: sameNick ? "Taj nadimak je već zauzet." : "Taj korisnički ID je već zauzet." });
    }
    if (novaSifra) {
      await turso.execute({
        sql: "UPDATE korisnici SET ime = ?, nadimak = ?, korisnicki_id = ?, datum_rodjenja = ?, sifra_hash = ? WHERE id = ?",
        args: [ime, nadimak, korisnickiId, datumRodjenja, hashPassword(novaSifra), me.id],
      });
    } else {
      await turso.execute({
        sql: "UPDATE korisnici SET ime = ?, nadimak = ?, korisnicki_id = ?, datum_rodjenja = ? WHERE id = ?",
        args: [ime, nadimak, korisnickiId, datumRodjenja, me.id],
      });
    }
    return res.json({ ok: true, user: { id: me.id, ime, nadimak, korisnicki_id: korisnickiId, avatar: me.avatar } });
  } catch (err) {
    console.error("Settings update error:", err);
    return res.status(500).json({ ok: false, error: "Greška pri čuvanju podešavanja." });
  }
});

app.post("/api/upload-avatar", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Nisi prijavljen." });
    const contentType = String(req.headers["content-type"] || "");
    const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!boundaryMatch) return res.status(400).json({ ok: false, error: "Izaberi sliku profila." });
    const boundary = boundaryMatch[1] || boundaryMatch[2];
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > 4 * 1024 * 1024) return res.status(413).json({ ok: false, error: "Profilna slika može imati najviše 4 MB." });
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks);
    const boundaryBuf = Buffer.from(`--${boundary}`);
    const headerEndMarker = Buffer.from("\r\n\r\n");
    let pos = raw.indexOf(boundaryBuf);
    let savedFile = null;
    while (pos !== -1) {
      const partStart = pos + boundaryBuf.length;
      if (raw.slice(partStart, partStart + 2).equals(Buffer.from("--"))) break;
      const headersEnd = raw.indexOf(headerEndMarker, partStart);
      if (headersEnd === -1) break;
      const headersText = raw.slice(partStart, headersEnd).toString("utf8");
      const dataStart = headersEnd + headerEndMarker.length;
      const nextBoundary = raw.indexOf(boundaryBuf, dataStart);
      if (nextBoundary === -1) break;
      const fileBuf = raw.slice(dataStart, nextBoundary - 2);
      const mime = (headersText.match(/Content-Type:\s*([^\r\n]+)/i)?.[1] || "").split(";")[0].trim().toLowerCase();
      const extensions = { "image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif", "image/webp": ".webp" };
      if (headersText.match(/filename="([^"]+)"/i) && fileBuf.length) {
        if (!extensions[mime]) return res.status(415).json({ ok: false, error: "Dozvoljene su JPG, PNG, GIF i WEBP slike." });
        const dir = path.join(__dirname, "uploads", "avatars");
        await fs.mkdir(dir, { recursive: true });
        const filename = `${me.id}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}${extensions[mime]}`;
        await fs.writeFile(path.join(dir, filename), fileBuf);
        savedFile = `/uploads/avatars/${filename}`;
        break;
      }
      pos = nextBoundary;
    }
    if (!savedFile) return res.status(400).json({ ok: false, error: "Slika nije pronađena." });
    await turso.execute({ sql: "UPDATE korisnici SET avatar_url = ? WHERE id = ?", args: [savedFile, me.id] });
    return res.status(201).json({ ok: true, avatar: savedFile });
  } catch (err) {
    console.error("Avatar upload error:", err);
    return res.status(500).json({ ok: false, error: "Greška pri postavljanju profilne slike." });
  }
});

app.post("/api/logout", (req, res) => {
  clearSessionCookie(req, res);
  return res.json({ ok: true });
});

app.get("/api/sobe/:slug/poruke", async (req, res) => {
  try {
    const slug = sanitizeSlug(req.params.slug);
    const hasAfter = Object.prototype.hasOwnProperty.call(req.query, "after");
    const afterId = Number(req.query.after);
    if (hasAfter && Number.isSafeInteger(afterId) && afterId >= 0) {
      // Jedna provera sesije po zahtevu; prisustvo, poruke i članovi se učitavaju paralelno.
      const me = await getSessionUser(req);
      if (await isPrivateRoom(slug)) {
        if (!me || !(await isPrivateRoomMember(slug, me.id))) return res.status(403).json({ ok: false, error: "Nemaš pristup ovoj privatnoj grupi." });
      }
      let guest = null;

      if (me) {
        const kicked = await turso.execute({
          sql: "SELECT 1 FROM soba_izbaceni_korisnici WHERE soba_slug = ? AND korisnik_id = ? LIMIT 1",
          args: [slug, me.id],
        });
        if (kicked.rows.length) {
          return res.status(403).json({ ok: false, code: "IZBACEN_IZ_SOBE", error: "Izbačen si iz ove sobe." });
        }
      } else {
        const cookies = parseCookies(req);
        guest = verifySession(cookies[GUEST_COOKIE_NAME]);
        if (guest?.gid) {
          const kicked = await turso.execute({
            sql: "SELECT 1 FROM soba_izbaceni_gosti WHERE soba_slug = ? AND guest_id = ? LIMIT 1",
            args: [slug, String(guest.gid)],
          });
          if (kicked.rows.length) {
            return res.status(403).json({ ok: false, code: "IZBACEN_IZ_SOBE", error: "Izbačen si iz ove sobe." });
          }
        }
      }

      let presenceTask = Promise.resolve();

      if (req.query.touch === "1") {
        if (me) {
          presenceTask = turso.execute({
            sql: "INSERT INTO soba_prisustvo (soba_slug, korisnik_id, vidjen_at) VALUES (?, ?, datetime('now')) ON CONFLICT(soba_slug, korisnik_id) DO UPDATE SET vidjen_at = datetime('now')",
            args: [slug, me.id],
          });
        } else {
          // Polling samo osvežava već postojeću gostujuću sesiju; ne kreira goste.
          const cookies = parseCookies(req);
          const existingGuest = verifySession(cookies[GUEST_COOKIE_NAME]);
          if (existingGuest?.gid) {
            guest = {
              guestId: String(existingGuest.gid),
              nadimak: String(existingGuest.gnick || `Gost_${String(existingGuest.gid).slice(0, 4)}`),
            };
            presenceTask = turso.execute({
              sql: "INSERT INTO soba_gosti_prisustvo (soba_slug, guest_id, nadimak, vidjen_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(soba_slug, guest_id) DO UPDATE SET nadimak = excluded.nadimak, vidjen_at = datetime('now')",
              args: [slug, guest.guestId, guest.nadimak],
            });
          }
        }
      }

      const [room, rows, clanovi, canModerate] = await Promise.all([
        turso.execute({
          sql: "SELECT slug, naziv, opis FROM sobe WHERE slug = ? AND aktivan = 1 LIMIT 1",
          args: [slug],
        }),
        turso.execute({
          sql: `SELECT p.id, p.posiljalac_id, p.guest_id, p.guest_nadimak, p.vrsta, p.sadrzaj_tekst, p.media_url, p.poslato_at,
                       k.nadimak, k.korisnicki_id, k.avatar_url, k.uloga
                FROM soba_poruke_v2 p LEFT JOIN korisnici k ON k.id = p.posiljalac_id
                WHERE p.soba_slug = ? AND p.id > ? ORDER BY p.id ASC LIMIT 100`,
          args: [slug, afterId],
        }),
        buildRoomMembers(slug),
        me ? canModerateRoom(me, slug) : Promise.resolve(false),
        presenceTask,
      ]);
      if (!room.rows.length) return res.status(404).json({ ok: false, error: "Soba ne postoji." });

      if (me && rows.rows.length) {
        const lastReadId = Math.max(...rows.rows.map((m) => Number(m.id) || 0));
        await turso.execute({
          sql: `INSERT INTO soba_poruke_procitano (soba_slug, korisnik_id, last_message_id)
                VALUES (?, ?, ?)
                ON CONFLICT(soba_slug, korisnik_id) DO UPDATE SET
                  last_message_id = MAX(last_message_id, excluded.last_message_id),
                  updated_at = datetime('now')`,
          args: [slug, me.id, lastReadId],
        });
      }

      return res.json({
        ok: true,
        delta: true,
        soba: room.rows[0],
        poruke: rows.rows.map((m) => ({
          id: Number(m.id), posiljalac_id: Number(m.posiljalac_id),
          nadimak: m.nadimak || m.guest_nadimak || "Gost", korisnicki_id: m.korisnicki_id || (m.posiljalac_id ? String(m.posiljalac_id) : null), avatar: m.avatar_url || DEFAULT_AVATAR,
          uloga: m.uloga || "gost", je_gost: !m.posiljalac_id, guest_id: m.guest_id || null, vrsta: m.vrsta, sadrzaj_tekst: m.sadrzaj_tekst,
          media_url: m.media_url, poslato_at: m.poslato_at,
        })),
        clanovi,
        me: me ? { id: me.id, uloga: me.uloga, nadimak: me.nadimak, can_moderate: canModerate } : null,
      });
    }

    const state = await buildRoomState(slug, req, res);
    if (!state) return res.status(404).json({ ok: false, error: "Soba ne postoji." });
    return res.json(state);
  } catch (err) {
    console.error("Room load error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.post("/api/sobe/:slug/napusti", async (req, res) => {
  try {
    const slug = sanitizeSlug(req.params.slug);
    const me = await getSessionUser(req);
    if (me) {
      await turso.execute({ sql: "DELETE FROM soba_prisustvo WHERE soba_slug = ? AND korisnik_id = ?", args: [slug, me.id] });
      return res.json({ ok: true });
    }
    const cookies = parseCookies(req);
    const guest = verifySession(cookies[GUEST_COOKIE_NAME]);
    if (guest?.gid) {
      await turso.execute({ sql: "DELETE FROM soba_gosti_prisustvo WHERE soba_slug = ? AND guest_id = ?", args: [slug, String(guest.gid)] });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error("Room leave error:", err);
    return res.status(500).json({ ok: false });
  }
});

app.post("/api/sobe/:slug/poruke", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    const slug = sanitizeSlug(req.params.slug);
    const privateRoom = await isPrivateRoom(slug);
    if (privateRoom && (!me || !(await isPrivateRoomMember(slug, me.id)))) {
      return res.status(403).json({ ok: false, error: "Nemaš pristup ovoj privatnoj grupi." });
    }

    let guest = null;
    if (me) {
      const kicked = await turso.execute({
        sql: "SELECT 1 FROM soba_izbaceni_korisnici WHERE soba_slug = ? AND korisnik_id = ? LIMIT 1",
        args: [slug, me.id],
      });
      if (kicked.rows.length) return res.status(403).json({ ok: false, code: "IZBACEN_IZ_SOBE", error: "Izbačen si iz ove sobe." });
    } else {
      guest = verifySession(parseCookies(req)[GUEST_COOKIE_NAME]);
      if (!guest?.gid) return res.status(401).json({ ok: false, error: "Unesi nadimak na početnoj strani da bi pisao kao gost." });
      const kicked = await turso.execute({
        sql: "SELECT 1 FROM soba_izbaceni_gosti WHERE soba_slug = ? AND guest_id = ? LIMIT 1",
        args: [slug, String(guest.gid)],
      });
      if (kicked.rows.length) return res.status(403).json({ ok: false, code: "IZBACEN_IZ_SOBE", error: "Izbačen si iz ove sobe." });
    }

    const room = await turso.execute({ sql: "SELECT 1 FROM sobe WHERE slug = ? AND aktivan = 1 LIMIT 1", args: [slug] });
    if (!room.rows.length) return res.status(404).json({ ok: false, error: "Soba ne postoji." });

    const vrsta = ["tekst", "audio", "video", "nalepnica"].includes(req.body.vrsta) ? req.body.vrsta : "tekst";
    const tekst = req.body.sadrzaj_tekst ? String(req.body.sadrzaj_tekst).trim().slice(0, 4000) : null;
    const mediaUrl = req.body.media_url ? String(req.body.media_url).trim() : null;
    if (!tekst && !mediaUrl) return res.status(400).json({ ok: false, error: "Poruka je prazna." });
    if (vrsta !== "tekst" && !mediaUrl) return res.status(400).json({ ok: false, error: "Nedostaje prilog." });
    if (mediaUrl && !mediaUrl.startsWith("/uploads/poruke/") && !(vrsta === "nalepnica" && /^https:\/\//i.test(mediaUrl))) return res.status(400).json({ ok: false, error: "Neispravna putanja medija." });

    if (me) {
      await turso.execute({
        sql: "INSERT INTO soba_prisustvo (soba_slug, korisnik_id, vidjen_at) VALUES (?, ?, datetime('now')) ON CONFLICT(soba_slug, korisnik_id) DO UPDATE SET vidjen_at = datetime('now')",
        args: [slug, me.id],
      });
    } else {
      await turso.execute({
        sql: "INSERT INTO soba_gosti_prisustvo (soba_slug, guest_id, nadimak, vidjen_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(soba_slug, guest_id) DO UPDATE SET nadimak = excluded.nadimak, vidjen_at = datetime('now')",
        args: [slug, String(guest.gid), String(guest.gnick || "Gost")],
      });
    }

    const inserted = await turso.execute({
      sql: `INSERT INTO soba_poruke_v2 (soba_slug, posiljalac_id, guest_id, guest_nadimak, vrsta, sadrzaj_tekst, media_url)
            VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id, poslato_at`,
      args: [slug, me?.id || null, guest?.gid ? String(guest.gid) : null, guest?.gnick || null, vrsta, tekst, mediaUrl],
    });
    const m = inserted.rows[0];
    return res.status(201).json({ ok: true, id: Number(m.id), poruka: {
      id: Number(m.id), posiljalac_id: me?.id || null, guest_id: guest?.gid ? String(guest.gid) : null,
      nadimak: me?.nadimak || guest?.gnick || "Gost", avatar: me?.avatar || DEFAULT_AVATAR,
      uloga: me?.uloga || "gost", je_gost: !me, vrsta, sadrzaj_tekst: tekst, media_url: mediaUrl, poslato_at: m.poslato_at,
    } });
  } catch (err) {
    console.error("Room message error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.post("/api/sobe/:slug/poruke/:messageId/obrisi", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    const guest = me ? null : verifySession(parseCookies(req)[GUEST_COOKIE_NAME]);
    if (!me && !guest?.gid) return res.status(401).json({ ok: false, error: "Nisi prepoznat kao pošiljalac poruke." });

    const slug = sanitizeSlug(req.params.slug);
    const messageId = Number(req.params.messageId);
    if (!Number.isSafeInteger(messageId) || messageId <= 0) {
      return res.status(400).json({ ok: false, error: "Neispravna poruka." });
    }

    // Registrovani korisnik/gost briše svoje poruke; admin i moderator imaju dodatna prava.
    const deleted = await turso.execute({
      sql: `DELETE FROM soba_poruke_v2
            WHERE id = ? AND soba_slug = ?
              AND (
                (? IS NOT NULL AND posiljalac_id = ?)
                OR (? IS NOT NULL AND guest_id = ?)
                OR ? = 'admin'
                OR (? = 'moderator' AND EXISTS (
                  SELECT 1 FROM soba_moderatori
                  WHERE soba_slug = ? AND korisnik_id = ?
                ))
              )
            RETURNING id`,
      args: [
        messageId, slug,
        me?.id ?? null, me?.id ?? null,
        guest?.gid ? String(guest.gid) : null, guest?.gid ? String(guest.gid) : null,
        me?.uloga || "", me?.uloga || "", slug, me?.id ?? 0,
      ],
    });
    if (!deleted.rows.length) {
      const exists = await turso.execute({
        sql: "SELECT 1 FROM soba_poruke_v2 WHERE id = ? AND soba_slug = ? LIMIT 1",
        args: [messageId, slug],
      });
      if (!exists.rows.length) return res.status(404).json({ ok: false, error: "Poruka više ne postoji." });
      return res.status(403).json({ ok: false, error: "Možeš obrisati samo svoje poruke." });
    }
    return res.json({ ok: true, id: messageId });
  } catch (err) {
    console.error("Delete room message error:", err);
    return res.status(500).json({ ok: false, error: "Greška pri brisanju poruke." });
  }
});

app.post("/api/mod/sobe/:slug/izbaci/:userId", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Moraš biti prijavljen." });

    const slug = sanitizeSlug(req.params.slug);
    if (!slug) return res.status(400).json({ ok: false, error: "Neispravna soba." });

    // Admin može da izbacuje iz svih soba; moderator samo iz sobe
    // za koju ima upis u soba_moderatori.
    if (me.uloga !== "admin") {
      if (me.uloga !== "moderator") {
        return res.status(403).json({ ok: false, error: "Nemaš dozvolu za izbacivanje članova." });
      }
      const assignment = await turso.execute({
        sql: "SELECT 1 FROM soba_moderatori WHERE soba_slug = ? AND korisnik_id = ? LIMIT 1",
        args: [slug, me.id],
      });
      if (!assignment.rows.length) {
        return res.status(403).json({ ok: false, error: "Možeš izbacivati članove samo iz svoje sobe." });
      }
    }

    const targetId = Number(req.params.userId);
    if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId === me.id) {
      return res.status(400).json({ ok: false, error: "Neispravan korisnik." });
    }

    const target = await turso.execute({
      sql: "SELECT uloga FROM korisnici WHERE id = ? AND aktivan = 1 LIMIT 1",
      args: [targetId],
    });
    if (!target.rows.length) return res.status(404).json({ ok: false, error: "Korisnik ne postoji." });
    if (target.rows[0].uloga === "admin") {
      return res.status(403).json({ ok: false, error: "Administratori se ne mogu izbacivati iz sobe." });
    }

    const removed = await turso.execute({
      sql: "DELETE FROM soba_prisustvo WHERE soba_slug = ? AND korisnik_id = ? RETURNING korisnik_id",
      args: [slug, targetId],
    });
    if (!removed.rows.length) {
      return res.status(404).json({ ok: false, error: "Korisnik više nije u ovoj sobi." });
    }
    await turso.execute({
      sql: "INSERT INTO soba_izbaceni_korisnici (soba_slug, korisnik_id, izbacen_at) VALUES (?, ?, datetime('now')) ON CONFLICT(soba_slug, korisnik_id) DO UPDATE SET izbacen_at = datetime('now')",
      args: [slug, targetId],
    });
    return res.json({ ok: true, user_id: targetId, soba_slug: slug });
  } catch (err) {
    console.error("Kick error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.get("/api/mod/sobe/:slug/izbaceni", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Moraš biti prijavljen." });
    const slug = sanitizeSlug(req.params.slug);
    if (!slug) return res.status(400).json({ ok: false, error: "Neispravna soba." });
    if (me.uloga !== "admin") {
      if (me.uloga !== "moderator") return res.status(403).json({ ok: false, error: "Nemaš dozvolu." });
      const assignment = await turso.execute({
        sql: "SELECT 1 FROM soba_moderatori WHERE soba_slug = ? AND korisnik_id = ? LIMIT 1",
        args: [slug, me.id],
      });
      if (!assignment.rows.length) return res.status(403).json({ ok: false, error: "Možeš upravljati samo svojom sobom." });
    }
    const result = await turso.execute({
      sql: `SELECT k.id, k.nadimak, k.ime, k.avatar_url, i.izbacen_at
            FROM soba_izbaceni_korisnici i
            JOIN korisnici k ON k.id = i.korisnik_id
            WHERE i.soba_slug = ?
            ORDER BY i.izbacen_at DESC`,
      args: [slug],
    });
    return res.json({ ok: true, korisnici: result.rows });
  } catch (err) {
    console.error("List kicked users error:", err);
    return res.status(500).json({ ok: false, error: "Greška pri učitavanju izbačenih korisnika." });
  }
});

app.post("/api/mod/sobe/:slug/vrati/:userId", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Moraš biti prijavljen." });
    const slug = sanitizeSlug(req.params.slug);
    const targetId = Number(req.params.userId);
    if (!slug || !Number.isSafeInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ ok: false, error: "Neispravni podaci." });
    }
    if (me.uloga !== "admin") {
      if (me.uloga !== "moderator") return res.status(403).json({ ok: false, error: "Nemaš dozvolu." });
      const assignment = await turso.execute({
        sql: "SELECT 1 FROM soba_moderatori WHERE soba_slug = ? AND korisnik_id = ? LIMIT 1",
        args: [slug, me.id],
      });
      if (!assignment.rows.length) return res.status(403).json({ ok: false, error: "Možeš vraćati korisnike samo u svojoj sobi." });
    }
    const target = await turso.execute({
      sql: "SELECT id FROM korisnici WHERE id = ? AND aktivan = 1 LIMIT 1",
      args: [targetId],
    });
    if (!target.rows.length) return res.status(404).json({ ok: false, error: "Korisnik ne postoji ili nije aktivan." });
    const restored = await turso.execute({
      sql: "DELETE FROM soba_izbaceni_korisnici WHERE soba_slug = ? AND korisnik_id = ? RETURNING korisnik_id",
      args: [slug, targetId],
    });
    if (!restored.rows.length) return res.status(404).json({ ok: false, error: "Korisnik nije na spisku izbačenih." });
    return res.json({ ok: true, user_id: targetId, soba_slug: slug });
  } catch (err) {
    console.error("Restore room user error:", err);
    return res.status(500).json({ ok: false, error: "Greška pri vraćanju korisnika." });
  }
});

app.post("/api/mod/sobe/:slug/izbaci-gosta/:guestId", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Moraš biti prijavljen." });

    const slug = sanitizeSlug(req.params.slug);
    const guestId = String(req.params.guestId || "").trim();
    if (!slug) return res.status(400).json({ ok: false, error: "Neispravna soba." });
    if (!guestId || guestId.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(guestId)) {
      return res.status(400).json({ ok: false, error: "Neispravan gost." });
    }

    if (me.uloga !== "admin") {
      if (me.uloga !== "moderator") {
        return res.status(403).json({ ok: false, error: "Nemaš dozvolu za izbacivanje članova." });
      }
      const assignment = await turso.execute({
        sql: "SELECT 1 FROM soba_moderatori WHERE soba_slug = ? AND korisnik_id = ? LIMIT 1",
        args: [slug, me.id],
      });
      if (!assignment.rows.length) {
        return res.status(403).json({ ok: false, error: "Možeš izbacivati članove samo iz svoje sobe." });
      }
    }

    const removed = await turso.execute({
      sql: "DELETE FROM soba_gosti_prisustvo WHERE soba_slug = ? AND guest_id = ? RETURNING guest_id",
      args: [slug, guestId],
    });
    if (!removed.rows.length) {
      return res.status(404).json({ ok: false, error: "Gost više nije u ovoj sobi." });
    }
    await turso.execute({
      sql: "INSERT INTO soba_izbaceni_gosti (soba_slug, guest_id, izbacen_at) VALUES (?, ?, datetime('now')) ON CONFLICT(soba_slug, guest_id) DO UPDATE SET izbacen_at = datetime('now')",
      args: [slug, guestId],
    });
    return res.json({ ok: true, guest_id: guestId, soba_slug: slug });
  } catch (err) {
    console.error("Kick guest error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.post("/api/prijave", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Moraš biti prijavljen da prijaviš poruku." });

    const porukaId = req.body.poruka_id ? Number(req.body.poruka_id) : null;
    const sobaSlug = sanitizeSlug(req.body.soba_slug || "");
    const prijavljeniId = Number(req.body.prijavljeni_id);
    const razlog = String(req.body.razlog || "").trim().slice(0, 300);
    const snapshot = String(req.body.sadrzaj_snapshot || "").trim().slice(0, 500);

    if (!Number.isInteger(prijavljeniId) || prijavljeniId <= 0 || !razlog) {
      return res.status(400).json({ ok: false, error: "Navedi razlog prijave." });
    }

    const inserted = await turso.execute({
      sql: `
        INSERT INTO prijave (poruka_id, soba_slug, prijavio_id, prijavljeni_id, razlog, sadrzaj_snapshot)
        VALUES (?, ?, ?, ?, ?, ?)
      `,
      args: [porukaId, sobaSlug || null, me.id, prijavljeniId, razlog, snapshot],
    });

    return res.status(201).json({ ok: true, id: Number(inserted.lastInsertRowid) });
  } catch (err) {
    console.error("Report create error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.get("/api/mod/prijave", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me || !["admin", "moderator"].includes(me.uloga)) {
      return res.status(403).json({ ok: false, error: "Nemate pristup prijavama." });
    }

    const sql =
      me.uloga === "admin"
        ? `
          SELECT
            pr.id, pr.poruka_id, pr.soba_slug, pr.razlog, pr.sadrzaj_snapshot, pr.status, pr.kreirano_at,
            pr.prijavljeni_id,
            k1.nadimak AS prijavio_nadimak,
            k2.nadimak AS prijavljeni_nadimak,
            k2.uloga AS prijavljeni_uloga,
            k2.opomene AS prijavljeni_opomene,
            k2.suspendovan_do AS prijavljeni_suspendovan_do
          FROM prijave pr
          JOIN korisnici k1 ON k1.id = pr.prijavio_id
          LEFT JOIN korisnici k2 ON k2.id = pr.prijavljeni_id
          ORDER BY CASE pr.status WHEN 'otvorena' THEN 0 ELSE 1 END, pr.id DESC
          LIMIT 100
        `
        : `
          SELECT
            pr.id, pr.poruka_id, pr.soba_slug, pr.razlog, pr.sadrzaj_snapshot, pr.status, pr.kreirano_at,
            pr.prijavljeni_id,
            k1.nadimak AS prijavio_nadimak,
            k2.nadimak AS prijavljeni_nadimak,
            k2.uloga AS prijavljeni_uloga,
            k2.opomene AS prijavljeni_opomene,
            k2.suspendovan_do AS prijavljeni_suspendovan_do
          FROM prijave pr
          JOIN soba_moderatori sm
            ON sm.soba_slug = pr.soba_slug AND sm.korisnik_id = ?
          JOIN korisnici k1 ON k1.id = pr.prijavio_id
          LEFT JOIN korisnici k2 ON k2.id = pr.prijavljeni_id
          ORDER BY CASE pr.status WHEN 'otvorena' THEN 0 ELSE 1 END, pr.id DESC
          LIMIT 100
        `;

    const rows =
      me.uloga === "admin"
        ? await turso.execute(sql)
        : await turso.execute({ sql, args: [me.id] });

    return res.json({ ok: true, prijave: rows.rows });
  } catch (err) {
    console.error("Report list error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.post("/api/mod/prijave/:id/resi", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me || !["admin", "moderator"].includes(me.uloga)) {
      return res.status(403).json({ ok: false, error: "Nemate dozvolu." });
    }

    const prijavaId = Number(req.params.id);
    const akcija = String(req.body.akcija || "");
    const dani = Math.max(1, Math.min(365, Number(req.body.dani || 3)));
    const napomena = String(req.body.napomena || "").trim().slice(0, 300);

    const found = await turso.execute({
      sql: "SELECT id, soba_slug, prijavljeni_id FROM prijave WHERE id = ? LIMIT 1",
      args: [prijavaId],
    });
    if (found.rows.length === 0) return res.status(404).json({ ok: false, error: "Prijava ne postoji." });

    const allowed = await canModerateRoom(me, found.rows[0].soba_slug);
    if (!allowed) {
      return res.status(403).json({ ok: false, error: "Niste moderator ove sobe." });
    }

    const targetId = Number(found.rows[0].prijavljeni_id);
    const kaznenaAkcija = ["opomena", "suspenzija", "brisanje"].includes(akcija);
    if (kaznenaAkcija && targetId === me.id) {
      return res.status(400).json({ ok: false, error: "Ne možeš kazniti samog sebe." });
    }
    if (!["opomena", "suspenzija", "brisanje", "odbaci"].includes(akcija)) {
      return res.status(400).json({ ok: false, error: "Nepoznata radnja." });
    }

    let noviStatus = "odbacena";
    if (akcija === "opomena") {
      noviStatus = "opomena";
      await turso.execute({ sql: "UPDATE korisnici SET opomene = COALESCE(opomene, 0) + 1 WHERE id = ?", args: [targetId] });
    } else if (akcija === "suspenzija") {
      noviStatus = "suspendovan";
      await turso.execute({
        sql: "UPDATE korisnici SET suspendovan_do = datetime('now', '+' || ? || ' days') WHERE id = ? AND uloga != 'admin'",
        args: [dani, targetId],
      });
      await turso.execute({ sql: "DELETE FROM soba_prisustvo WHERE korisnik_id = ?", args: [targetId] });
    } else if (akcija === "brisanje") {
      noviStatus = "obrisan";
      await turso.execute({ sql: "DELETE FROM korisnici WHERE id = ? AND uloga != 'admin'", args: [targetId] });
    }

    await turso.execute({
      sql: "UPDATE prijave SET status = ?, resio_id = ?, napomena_admina = ?, reseno_at = datetime('now') WHERE id = ?",
      args: [noviStatus, me.id, napomena || null, prijavaId],
    });

    return res.json({ ok: true, status: noviStatus });
  } catch (err) {
    console.error("Report resolve error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.post("/api/admin/korisnici/:id/moderator", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: "Nisi prijavljen." });
    if (me.uloga !== "admin") return res.status(403).json({ ok: false, error: "Samo admin može dodeliti ulogu moderatora." });

    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) return res.status(400).json({ ok: false, error: "Neispravan ID korisnika." });

    const sobaSlug = sanitizeSlug(req.body?.soba_slug || "glavna");
    await turso.execute({ sql: "UPDATE korisnici SET uloga = 'moderator' WHERE id = ? AND uloga != 'admin'", args: [targetId] });
    if (sobaSlug) {
      await turso.execute({
        sql: "INSERT OR IGNORE INTO soba_moderatori (soba_slug, korisnik_id) VALUES (?, ?)",
        args: [sobaSlug, targetId],
      });
    }
    return res.json({ ok: true, uloga: "moderator", soba_slug: sobaSlug || null });
  } catch (err) {
    console.error("Promote mod error:", err);
    return res.status(500).json({ ok: false, error: "Greška na serveru." });
  }
});

app.post("/api/upload-media", async (req, res) => {
  try {
    const me = await getSessionUser(req);
    const guest = me ? null : verifySession(parseCookies(req)[GUEST_COOKIE_NAME]);
    if (!me && !guest?.gid) return res.status(401).json({ ok: false, error: "Prijavi se ili unesi nadimak za ulazak kao gost." });

    const contentType = String(req.headers["content-type"] || "");
    const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!boundaryMatch) return res.status(400).json({ ok: false, error: "Neispravan upload format." });

    const boundary = boundaryMatch[1] || boundaryMatch[2];
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > MAX_MEDIA_BYTES) return res.status(413).json({ ok: false, error: "Fajl je prevelik." });
      chunks.push(chunk);
    }

    const raw = Buffer.concat(chunks);
    const boundaryBuf = Buffer.from(`--${boundary}`);
    const headerEndMarker = Buffer.from("\r\n\r\n");

    let pos = raw.indexOf(boundaryBuf);
    let savedFile = null;
    while (pos !== -1) {
      const partStart = pos + boundaryBuf.length;
      if (raw.slice(partStart, partStart + 2).equals(Buffer.from("--"))) break;
      const headersEnd = raw.indexOf(headerEndMarker, partStart);
      if (headersEnd === -1) break;

      const headersText = raw.slice(partStart, headersEnd).toString("utf8");
      const dataStart = headersEnd + headerEndMarker.length;
      const nextBoundary = raw.indexOf(boundaryBuf, dataStart);
      if (nextBoundary === -1) break;

      const fileBuf = raw.slice(dataStart, nextBoundary - 2);
      const fnMatch = headersText.match(/filename="([^"]+)"/i);
      const ctMatch = headersText.match(/Content-Type:\s*([^\r\n]+)/i);

      if (fnMatch && fileBuf.length > 0) {
        const mime = (ctMatch?.[1] || "").split(";")[0].trim().toLowerCase();
        const allowedTypes = {
          "image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif", "image/webp": ".webp",
          "audio/webm": ".webm", "audio/ogg": ".ogg", "audio/mp4": ".m4a",
          "video/webm": ".webm", "video/mp4": ".mp4", "video/quicktime": ".mov",
        };
        if (!allowedTypes[mime]) return res.status(415).json({ ok: false, error: "Format fajla nije podržan." });
        const safeExt = allowedTypes[mime];

        await fs.mkdir(UPLOAD_DIR, { recursive: true });
        const ownerTag = me ? `u${me.id}` : `g${String(guest.gid).slice(0, 12)}`;
        const filename = `${ownerTag}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}${safeExt}`;
        await fs.writeFile(path.join(UPLOAD_DIR, filename), fileBuf);
        savedFile = `/uploads/poruke/${filename}`;
        break;
      }
      pos = nextBoundary;
    }

    if (!savedFile) return res.status(400).json({ ok: false, error: "Fajl nije pronađen u zahtevu." });
    return res.status(201).json({ ok: true, url: savedFile });
  } catch (err) {
    console.error("Upload media error:", err);
    return res.status(500).json({ ok: false, error: "Greška pri čuvanju fajla." });
  }
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Odlutalište radi na http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("DB init failed:", err);
    process.exit(1);
  });