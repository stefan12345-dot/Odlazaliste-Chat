(async function () {

    const nav = document.querySelector("nav");
    if (!nav) return;

    // Označi trenutnu stranicu istim utisnutim efektom kao na Zahtevima za prijavu.
    const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";
    const navLinks = [...nav.querySelectorAll("a[href]")];
    let activeLink = null;
    let activeLength = -1;
    for (const link of navLinks) {
      try {
        const url = new URL(link.href, window.location.origin);
        const linkPath = url.pathname.replace(/\/+$/, "") || "/";
        const matches = linkPath === "/"
          ? currentPath === "/"
          : currentPath === linkPath || currentPath.startsWith(linkPath + "/");
        if (matches && linkPath.length > activeLength) {
          activeLink = link;
          activeLength = linkPath.length;
        }
      } catch {}
      link.classList.remove("active");
    }
    activeLink?.classList.add("active");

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

      // Prijavljeni korisnici ne koriste gostujući ulaz u nasumičnu sobu.
      document.querySelector(".main-section")?.setAttribute("hidden", "");
      document.querySelector(".brze-sobe")?.removeAttribute("hidden");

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

      const badgeTargets = [
        { href: "/javne_sobe/", key: "sobe" },
        { href: "/moje_poruke/", key: "privatne_poruke" },
        { href: "/zahtevi-za-prijavu/", key: "zahtevi" },
      ];
      const badges = new Map();
      for (const item of badgeTargets) {
        const link = nav.querySelector(`a[href="${item.href}"]`);
        if (!link) continue;
        const badge = document.createElement("span");
        badge.className = "nav-obavestenja-broj";
        badge.style.cssText = "display:none;align-items:center;justify-content:center;min-width:17px;height:17px;padding:0 4px;margin-left:5px;border-radius:10px;background:#d71920;color:#fff;font:bold 11px Arial,sans-serif;line-height:17px;vertical-align:middle;box-sizing:border-box;";
        badge.setAttribute("aria-label", "Broj novih obaveštenja");
        link.appendChild(badge);
        badges.set(item.key, badge);
      }

      async function refreshNotifications() {
        try {
          const response = await fetch("/api/obavestenja", {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (!response.ok) return;
          const counts = await response.json();
          for (const [key, badge] of badges) {
            const count = Math.max(0, Number(counts[key]) || 0);
            badge.textContent = count > 99 ? "99+" : String(count);
            badge.style.display = count > 0 ? "inline-flex" : "none";
          }
        } catch {
          // Brojači se ponovo pokušavaju učitati u sledećem ciklusu.
        }
      }

      refreshNotifications();
      window.setInterval(refreshNotifications, 5000);
    } catch {
      // Ako server nije dostupan, ostaje podrazumevani nav
    }
  })();