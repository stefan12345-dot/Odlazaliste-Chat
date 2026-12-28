(function () {
  const list = document.getElementById("aktivni-lista");
  const status = document.getElementById("aktivni-status");
  const count = document.getElementById("aktivni-count");
  const search = document.getElementById("aktivni-search");
  const updated = document.getElementById("aktivni-updated");
  const year = document.getElementById("aktivni-year");
  const FALLBACK = "https://img.magnific.com/free-vector/user-blue-gradient_78370-4692.jpg?semt=ais_hybrid&w=740&q=80";
  let users = [];
  let myId = null;
  let busy = false;

  if (year) year.textContent = new Date().getFullYear();

  function render() {
    if (!list) return;
    const q = (search?.value || "").trim().toLocaleLowerCase("sr");
    const filtered = users.filter(user =>
      String(user.nadimak || "").toLocaleLowerCase("sr").includes(q) ||
      String(user.id).includes(q)
    );
    list.replaceChildren();
    for (const user of filtered) {
      const isMe = Number(user.id) === Number(myId);
      const card = document.createElement(isMe ? "div" : "a");
      card.className = "aktivni-kartica" + (isMe ? " svoj-profil" : "");
      if (!isMe) card.href = "/moje_poruke/?sa=" + encodeURIComponent(user.id);
      const wrap = document.createElement("span");
      wrap.className = "aktivni-avatar-wrap";
      const img = document.createElement("img");
      img.className = "aktivni-avatar";
      img.src = user.avatar || FALLBACK;
      img.alt = "Profilna slika korisnika " + user.nadimak;
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", () => { img.src = FALLBACK; }, { once: true });
      const dot = document.createElement("i");
      dot.className = "aktivni-dot";
      wrap.append(img, dot);

      const info = document.createElement("span");
      info.className = "aktivni-info";
      const name = document.createElement("span");
      name.className = "aktivni-ime";
      name.textContent = user.nadimak + (isMe ? " (ti)" : "");
      const meta = document.createElement("span");
      meta.className = "aktivni-meta";
      meta.textContent = "Korisnički ID: #" + user.id;
      if (user.uloga === "admin" || user.uloga === "moderator") {
        const role = document.createElement("span");
        role.className = "aktivni-meta aktivni-rola";
        role.textContent = user.uloga === "admin" ? "Administrator" : "Moderator";
        info.append(name, meta, role);
      } else {
        info.append(name, meta);
      }
      if (!isMe) {
        const hint = document.createElement("span");
        hint.className = "aktivni-chat-hint";
        hint.textContent = "Klikni za privatno ćaskanje";
        info.appendChild(hint);
      }
      card.append(wrap, info);
      list.appendChild(card);
    }
    if (count) count.textContent = filtered.length + " / " + users.length + " aktivnih";
    if (status) status.textContent = filtered.length ? "" : (users.length ? "Nema korisnika za ovu pretragu." : "Trenutno nema aktivnih korisnika.");
  }

  async function loadUsers() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const response = await fetch("/api/aktivni-korisnici", { credentials: "same-origin", cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        users = [];
        if (count) count.textContent = "—";
        if (status) status.textContent = "Za pregled aktivnih korisnika prvo se prijavi.";
        list?.replaceChildren();
        return;
      }
      if (!response.ok || !data.ok) throw new Error(data.error || "Greška pri učitavanju.");
      users = Array.isArray(data.korisnici) ? data.korisnici : [];
      myId = data.moj_id;
      render();
      if (updated) updated.textContent = "Poslednje osvežavanje: " + new Date().toLocaleTimeString("sr-RS");
    } catch (error) {
      if (status && !users.length) status.textContent = error.message || "Ne mogu da učitam korisnike.";
    } finally {
      busy = false;
    }
  }

  search?.addEventListener("input", render);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadUsers(); });
  loadUsers();
  window.setInterval(loadUsers, 15000);
})();