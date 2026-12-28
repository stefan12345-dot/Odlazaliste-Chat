(async function () {
    async function sendActivityHeartbeat() {
      try { await fetch("/api/aktivnost", { method: "POST", credentials: "same-origin", cache: "no-store" }); } catch {}
    }
    sendActivityHeartbeat();
    window.setInterval(sendActivityHeartbeat, 30000);

    const nav = document.querySelector("nav");
    if (!nav) return;

    const FALLBACK_AVATAR =
      "https://img.magnific.com/free-vector/user-blue-gradient_78370-4692.jpg?semt=ais_hybrid&w=740&q=80";

    function createFallbackAvatarDataUri() {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">' +
        '<rect width="64" height="64" rx="8" fill="#1d8de0"/>' +
        '<circle cx="32" cy="24" r="11" fill="#e8f6ff"/>' +
        '<path d="M12 56c2-11 10-18 20-18s18 7 20 18" fill="#e8f6ff"/>' +
        "</svg>";
      return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
    }

    function applyDefaultNav() {
      const prijavaLink = nav.querySelector('a[href="/prijavi_se/"]');
      const regLink = nav.querySelector('a[href="/registruj_se/"]');
      if (prijavaLink) prijavaLink.style.display = "";
      if (regLink) regLink.style.display = "";
      nav.querySelector(".nav-profil")?.remove();
    }

    try {
      const res = await fetch("/api/me", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) return;

      const data = await res.json();
      const user = data && data.user;
      if (!user || !user.nadimak) {
        applyDefaultNav();
        return;
      }

      const prijavaLink = nav.querySelector('a[href="/prijavi_se/"]');
      const regLink = nav.querySelector('a[href="/registruj_se/"]');
      if (prijavaLink) prijavaLink.style.display = "none";
      if (regLink) regLink.style.display = "none";

      nav.querySelector(".nav-profil")?.remove();

      const box = document.createElement("div");
      box.className = "nav-profil";

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "nav-profil-btn";
      trigger.setAttribute("aria-expanded", "false");

      const img = document.createElement("img");
      img.className = "nav-avatar";
      img.referrerPolicy = "no-referrer";
      img.alt = `Profilna slika: ${user.nadimak}`;

      const rawAvatar =
        typeof user.avatar === "string" && user.avatar.trim()
          ? user.avatar.trim()
          : FALLBACK_AVATAR;

      let fallbackStage = 0;
      img.addEventListener("error", () => {
        if (fallbackStage === 0 && img.src !== FALLBACK_AVATAR) {
          fallbackStage = 1;
          img.src = FALLBACK_AVATAR;
          return;
        }
        if (fallbackStage < 2) {
          fallbackStage = 2;
          img.src = createFallbackAvatarDataUri();
        }
      });
      img.src = rawAvatar;

      const name = document.createElement("span");
      name.className = "nav-ime";
      name.textContent = user.nadimak;

      trigger.append(img, name);

      const menu = document.createElement("div");
      menu.className = "nav-dropdown";

      const settingsLink = document.createElement("a");
      settingsLink.href = "/podesavanja/";
      settingsLink.className = "nav-dropdown-item";
      settingsLink.textContent = "Podešavanja";

      const logoutBtn = document.createElement("button");
      logoutBtn.type = "button";
      logoutBtn.className = "nav-dropdown-item nav-dropdown-logout";
      logoutBtn.textContent = "Odjavi se";
      logoutBtn.addEventListener("click", async () => {
        try {
          await fetch("/api/logout", {
            method: "POST",
            credentials: "same-origin",
          });
        } finally {
          applyDefaultNav();
          window.location.href = "/prijavi_se/";
        }
      });

      menu.append(settingsLink, logoutBtn);

      trigger.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = menu.classList.toggle("open");
        trigger.setAttribute("aria-expanded", String(isOpen));
      });

      document.addEventListener("click", (e) => {
        if (!box.contains(e.target)) {
          menu.classList.remove("open");
          trigger.setAttribute("aria-expanded", "false");
        }
      });

      box.append(trigger, menu);
      nav.appendChild(box);
    } catch {
      // Ako server nije dostupan, ostaje podrazumevani nav
    }
  })();