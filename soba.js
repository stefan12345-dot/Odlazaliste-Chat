(function () {
  const FALLBACK_AVATAR =
    "https://img.magnific.com/free-vector/user-blue-gradient_78370-4692.jpg?semt=ais_hybrid&w=740&q=80";

  const mainEl = document.querySelector("main.soba-cet");
  const slug = mainEl?.dataset.soba || "glavna";

  const nazivEl = document.getElementById("soba-naziv");
  const opisEl = document.getElementById("soba-opis");
  const porukeEl = document.getElementById("soba-poruke");
  const clanoviEl = document.getElementById("soba-clanovi-lista");
  const brojClanovaEl = document.getElementById("soba-broj-clanova");
  const napomenaEl = document.getElementById("soba-prisustvo-napomena");

  const form = document.getElementById("soba-form");
  const textarea = document.getElementById("soba-textarea");
  const stickerBtn = document.getElementById("soba-sticker-btn");
  const stickerTray = document.getElementById("soba-sticker-tray");
  const recordBtn = document.getElementById("soba-record-btn");
  const videoInput = document.getElementById("soba-video-input");
  const imageInput = document.getElementById("soba-image-input");
  const imageBtn = document.getElementById("soba-image-btn");
  const videoBtn = document.getElementById("soba-video-btn");

  const modalEl = document.getElementById("korisnik-modal");
  const kmClose = document.getElementById("km-close");
  const kmNadimak = document.getElementById("km-nadimak");
  const kmAvatar = document.getElementById("km-avatar");
  const kmIme = document.getElementById("km-ime");
  const kmMeta = document.getElementById("km-meta");
  const kmStatus = document.getElementById("km-status");
  const kmModBtn = document.getElementById("km-mod-btn");
  const kmDmLink = document.getElementById("km-dm-link");
  const kickBtn = document.getElementById("km-kick-btn");

  let me = null;
  let guest = null;
  let selectedUser = null;
  let mediaRecorder = null;
  let audioChunks = [];
  let lastMessageId = 0;
  let pollBusy = false;
  let kickedOut = false;
  let pollTimer = null;

  const restorePanel = document.createElement("section");
  restorePanel.hidden = true;
  restorePanel.style.cssText = "margin-top:18px;padding-top:12px;border-top:1px solid #b8cce0;";
  const restoreTitle = document.createElement("h3");
  restoreTitle.textContent = "Izbačeni korisnici";
  restoreTitle.style.cssText = "margin:0 0 8px;font-size:16px;";
  const restoreList = document.createElement("div");
  restorePanel.append(restoreTitle, restoreList);
  clanoviEl?.parentElement?.appendChild(restorePanel);

  async function loadKickedUsers() {
    const canManage = me?.uloga === "admin" || (me?.uloga === "moderator" && Boolean(me?.can_moderate));
    if (!canManage) {
      restorePanel.hidden = true;
      return;
    }
    try {
      const response = await fetch(`/api/mod/sobe/${encodeURIComponent(slug)}/izbaceni`, {
        credentials: "same-origin", cache: "no-store"
      });
      if (!response.ok) {
        restorePanel.hidden = true;
        return;
      }
      const data = await response.json();
      restoreList.replaceChildren();
      for (const user of data.korisnici || []) {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;margin:6px 0;padding:6px;background:#edf4fb;border:1px solid #c5d7e8;border-radius:4px;";
        const name = document.createElement("span");
        name.textContent = user.nadimak;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "viber-btn-secondary";
        button.textContent = "Vrati u sobu";
        button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            const result = await fetch(`/api/mod/sobe/${encodeURIComponent(slug)}/vrati/${encodeURIComponent(user.id)}`, {
              method: "POST", credentials: "same-origin"
            });
            const payload = await result.json().catch(() => ({}));
            if (!result.ok || !payload.ok) {
              alert(payload.error || "Korisnik nije vraćen.");
              button.disabled = false;
              return;
            }
            await loadKickedUsers();
            await loadRoom();
          } catch {
            alert("Nema veze sa serverom. Pokušaj ponovo.");
            button.disabled = false;
          }
        });
        row.append(name, button);
        restoreList.appendChild(row);
      }
      restorePanel.hidden = !(data.korisnici || []).length;
    } catch {
      restorePanel.hidden = true;
    }
  }

  kickBtn?.addEventListener("click", async () => {
    if (!selectedUser || kickBtn.disabled) return;
    const isGuest = Boolean(selectedUser.je_gost);
    const targetId = isGuest ? selectedUser.guest_id : selectedUser.id;
    if (!targetId) return;
    const label = isGuest ? "gosta" : "korisnika";
    if (!confirm(`Da li sigurno želiš da izbaciš ${label} ${selectedUser.nadimak} iz ove sobe?`)) return;
    kickBtn.disabled = true;
    try {
      const action = isGuest
        ? `izbaci-gosta/${encodeURIComponent(targetId)}`
        : `izbaci/${encodeURIComponent(targetId)}`;
      const res = await fetch(
        `/api/mod/sobe/${encodeURIComponent(slug)}/${action}`,
        { method: "POST", credentials: "same-origin" }
      );
      const data = await res.json().catch(() => ({}));
      kmStatus.hidden = false;
      if (!res.ok || !data.ok) {
        kmStatus.textContent = data.error || "Greška pri izbacivanju.";
        return;
      }
      kmStatus.style.color = "#0a5a2b";
      kmStatus.textContent = `${selectedUser.nadimak} je izbačen iz sobe.`;
      kickBtn.hidden = true;
      await loadRoom();
    } catch {
      kmStatus.hidden = false;
      kmStatus.textContent = "Nema veze sa serverom. Pokušaj ponovo.";
    } finally {
      kickBtn.disabled = false;
    }
  });

  function openUserModal(user) {
    selectedUser = user;
    if (!modalEl) return;

    kmNadimak.textContent = user.nadimak;
    kmAvatar.src = user.avatar || FALLBACK_AVATAR;
    kmIme.textContent = user.ime || user.nadimak;
    const statusLabel = user.aktivan_u_sobi ? "aktivan" : "neaktivan";
    kmMeta.textContent = user.je_gost
      ? `Gost • ${statusLabel}`
      : `ID #${user.korisnicki_id || user.id} • uloga: ${user.uloga} • ${statusLabel}`;

    kmDmLink.hidden = Boolean(user.je_gost || !me);
    if (!user.je_gost && user.id) {
      kmDmLink.href = `/moje_poruke/?peer=${user.id}`;
    }

    kmStatus.hidden = true;
    kmStatus.style.color = "";

    const isAdmin = me && me.uloga === "admin";
    const canKickInThisRoom = me?.uloga === "admin" || (me?.uloga === "moderator" && Boolean(me?.can_moderate));
    const canPromote = isAdmin && !user.je_gost && user.uloga === "korisnik" && user.id !== me.id;
    kmModBtn.hidden = !canPromote;

    if (kickBtn) {
      kickBtn.hidden = !(canKickInThisRoom && (user.je_gost ? Boolean(user.guest_id) : user.id !== me.id && user.uloga !== "admin"));
    }

    modalEl.hidden = false;
  }

  kmClose?.addEventListener("click", () => {
    modalEl.hidden = true;
    selectedUser = null;
  });

  modalEl?.addEventListener("click", (e) => {
    if (e.target === modalEl) {
      modalEl.hidden = true;
      selectedUser = null;
    }
  });

  kmModBtn?.addEventListener("click", async () => {
    if (!selectedUser?.id) return;
    const res = await fetch(`/api/admin/korisnici/${selectedUser.id}/moderator`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ soba_slug: slug }),
    });
    const data = await res.json().catch(() => ({}));
    kmStatus.hidden = false;
    if (!res.ok || !data.ok) {
      kmStatus.textContent = data.error || "Greška pri dodeli uloge.";
      return;
    }
    selectedUser.uloga = "moderator";
    kmModBtn.hidden = true;
    kmStatus.style.color = "#0a5a2b";
    kmStatus.textContent = `${selectedUser.nadimak} je sada moderator sobe ${slug}.`;
    await loadRoom();
  });

  function renderMessage(m) {
    const item = document.createElement("article");
    item.className = "soba-poruka";
    item.dataset.messageId = String(m.id);

    const head = document.createElement("div");
    head.className = "soba-poruka-head";

    const autorBtn = document.createElement("button");
    autorBtn.type = "button";
    autorBtn.className = "soba-autor-btn";
    autorBtn.innerHTML = `<img src="${m.avatar || FALLBACK_AVATAR}" alt="" referrerpolicy="no-referrer"><span>${m.nadimak}</span>`;
    autorBtn.addEventListener("click", () =>
      openUserModal({
        id: m.posiljalac_id,
        guest_id: m.guest_id || null,
        nadimak: m.nadimak,
        korisnicki_id: m.korisnicki_id || m.posiljalac_id,
        ime: m.nadimak,
        avatar: m.avatar,
        uloga: m.uloga,
        je_gost: Boolean(m.je_gost),
        aktivan_u_sobi: true,
      })
    );
    head.appendChild(autorBtn);

    if (m.uloga === "admin" || m.uloga === "moderator") {
      const badge = document.createElement("span");
      badge.className = `soba-bedz ${m.uloga}`;
      badge.textContent = m.uloga;
      head.appendChild(badge);
    }

    const time = document.createElement("small");
    time.textContent = String(m.poslato_at || "").slice(11, 16);
    head.appendChild(time);

    if (me && !m.je_gost && m.posiljalac_id !== me.id) {
      const repBtn = document.createElement("button");
      repBtn.type = "button";
      repBtn.textContent = "Prijavi";
      repBtn.style.marginLeft = "8px";
      repBtn.style.fontSize = "11px";
      repBtn.addEventListener("click", async () => {
        const razlog = prompt("Zašto prijavljuješ ovu poruku?");
        if (!razlog || !razlog.trim()) return;
        const res = await fetch("/api/prijave", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            poruka_id: m.id,
            soba_slug: slug,
            prijavljeni_id: m.posiljalac_id,
            razlog: razlog.trim(),
            sadrzaj_snapshot: m.sadrzaj_tekst || `[${m.vrsta}]`,
          }),
        });
        alert(res.ok ? "Prijava je poslata na /zahtevi-za-prijavu/." : "Greška pri slanju prijave.");
      });
      head.appendChild(repBtn);
    }

    const canSeeDelete =
      (me && (
        Number(m.posiljalac_id) === Number(me.id) ||
        Boolean(me.can_moderate)
      )) ||
      (!me && guest?.guest_id && m.guest_id && String(guest.guest_id) === String(m.guest_id));
    if (canSeeDelete) {
      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "soba-poruka-obrisi";
      deleteBtn.textContent = "Obriši";
      deleteBtn.title = "Obriši poruku";
      deleteBtn.style.marginLeft = "8px";
      deleteBtn.style.fontSize = "11px";
      deleteBtn.addEventListener("click", async () => {
        if (!confirm("Da li sigurno želiš da obrišeš ovu poruku?")) return;
        deleteBtn.disabled = true;
        const nextItem = item.nextSibling;
        item.remove();
        try {
          const response = await fetch(
            `/api/sobe/${encodeURIComponent(slug)}/poruke/${encodeURIComponent(m.id)}/obrisi`,
            { method: "POST", credentials: "same-origin" }
          );
          const result = await response.json().catch(() => ({}));
          if (!response.ok || !result.ok) {
            if (nextItem && nextItem.parentNode === porukeEl) porukeEl.insertBefore(item, nextItem);
            else porukeEl.appendChild(item);
            alert(result.error || "Poruka nije obrisana.");
            deleteBtn.disabled = false;
          }
        } catch {
          if (nextItem && nextItem.parentNode === porukeEl) porukeEl.insertBefore(item, nextItem);
          else porukeEl.appendChild(item);
          alert("Nema veze sa serverom. Pokušaj ponovo.");
          deleteBtn.disabled = false;
        }
      });
      head.appendChild(deleteBtn);
    }

    item.appendChild(head);

    const mediaUrl = String(m.media_url || "");
    const isImage = /\.(?:jpe?g|png|gif|webp)(?:$|\?)/i.test(mediaUrl) || (m.vrsta === "tekst" && Boolean(mediaUrl));
    if (isImage && mediaUrl) {
      const img = document.createElement("img");
      img.src = mediaUrl; img.alt = "Slika u poruci"; img.loading = "lazy";
      img.style.maxWidth = "min(320px, 100%)"; img.style.maxHeight = "320px";
      img.style.objectFit = "contain"; img.style.borderRadius = "10px";
      item.appendChild(img);
    } else if (m.vrsta === "nalepnica") {
      const img = document.createElement("img");
      img.src = m.media_url;
      img.alt = "Nalepnica";
      img.referrerPolicy = "no-referrer";
      img.style.width = "112px";
      img.style.height = "112px";
      img.style.objectFit = "contain";
      item.appendChild(img);
    } else if (m.vrsta === "audio") {
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.preload = "metadata";
      audio.src = m.media_url;
      item.appendChild(audio);
    } else if (m.vrsta === "video") {
      const video = document.createElement("video");
      video.controls = true;
      video.preload = "metadata";
      video.src = m.media_url;
      video.style.maxWidth = "300px";
      video.style.borderRadius = "8px";
      item.appendChild(video);
    }
    if (m.sadrzaj_tekst) {
      const p = document.createElement("p");
      p.className = "soba-poruka-tekst";
      const stickerPattern = /\\[\\[sticker:(https:\\/\\/img\\.glittergfx\\.com\\/pixel\\/[^\\]\\s]+)\\]\\]/gi;
      let cursor = 0;
      let match;
      while ((match = stickerPattern.exec(m.sadrzaj_tekst)) !== null) {
        p.appendChild(document.createTextNode(m.sadrzaj_tekst.slice(cursor, match.index)));
        const sticker = document.createElement("img");
        sticker.src = match[1];
        sticker.alt = "Pixel nalepnica";
        sticker.loading = "lazy";
        sticker.referrerPolicy = "no-referrer";
        sticker.style.cssText = "display:inline-block;width:42px;height:42px;object-fit:contain;vertical-align:middle;margin:0 2px;";
        p.appendChild(sticker);
        cursor = match.index + match[0].length;
      }
      p.appendChild(document.createTextNode(m.sadrzaj_tekst.slice(cursor)));
      item.appendChild(p);
    }
    lastMessageId = Math.max(lastMessageId, Number(m.id) || 0);
    porukeEl.appendChild(item);
  }

  function renderMembers(clanoviData) {
    const clanovi = clanoviData || [];
    const aktivniCount = clanovi.filter((c) => c.aktivan_u_sobi).length;
    if (brojClanovaEl) brojClanovaEl.textContent = String(aktivniCount);

    clanoviEl.innerHTML = "";
    for (const c of clanovi) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "soba-clan-btn";
      const statusText = c.aktivan_u_sobi ? "aktivan" : "neaktivan";
      const statusClass = c.aktivan_u_sobi ? "is-active" : "is-idle";
      const tag = c.je_gost ? "gost" : c.uloga;
      btn.innerHTML = `
        <img src="${c.avatar || FALLBACK_AVATAR}" alt="" referrerpolicy="no-referrer">
        <span style="display:flex;flex-direction:column;min-width:0;">
          <span>${c.nadimak}</span>
          <small class="soba-status ${statusClass}">${statusText} • ${tag}</small>
        </span>
      `;
      btn.addEventListener("click", () => openUserModal(c));
      clanoviEl.appendChild(btn);
    }
  }

  function applyRoomData(data) {
    me = data.me || null;
    guest = data.guest || null;

    if (napomenaEl) napomenaEl.hidden = Boolean(me);
    if (nazivEl && data.soba) nazivEl.innerHTML = `<i class="fa-solid fa-hashtag"></i> ${data.soba.naziv}`;
    if (opisEl && data.soba) {
      opisEl.textContent = me
        ? `${data.soba.opis || "Javni čet"} • ${me.nadimak}`
        : `${data.soba.opis || "Javni čet"} • ${guest?.nadimak || "Gost"}`;
    }

    if (!data.delta) {
      porukeEl.innerHTML = "";
      lastMessageId = 0;
    }
    for (const m of data.poruke || []) {
      if (!porukeEl.querySelector(`[data-message-id="${Number(m.id)}"]`)) renderMessage(m);
    }
    if (!data.delta) porukeEl.scrollTop = porukeEl.scrollHeight;

    renderMembers(data.clanovi || []);

    const aside = document.querySelector("aside.soba-clanovi");
    if (aside) {
      let linkEl = document.getElementById("soba-zahtevi-link");
      const canSeeReports = me && ["admin", "moderator"].includes(me.uloga);
      if (canSeeReports && !linkEl) {
        linkEl = document.createElement("a");
        linkEl.id = "soba-zahtevi-link";
        linkEl.href = "/zahtevi-za-prijavu/";
        linkEl.className = "soba-btn";
        linkEl.style.display = "block";
        linkEl.style.margin = "10px";
        linkEl.style.textAlign = "center";
        linkEl.textContent = "Zahtevi za prijavu";
        aside.appendChild(linkEl);
      } else if (linkEl) {
        linkEl.hidden = !canSeeReports;
      }
    }
  }

  function hydrateRoomFromSsr() {
    const el = document.getElementById("room-ssr-data");
    if (!el) return false;
    try {
      const data = JSON.parse(el.textContent || "{}");
      if (!data?.ok) return false;
      applyRoomData(data);
      return true;
    } catch {
      return false;
    }
  }

  async function sendRoomMessage(payload) {
    const optimisticId = -Date.now();
    const optimisticMessage = {
      ...payload,
      id: optimisticId,
      posiljalac_id: me?.id,
      nadimak: me?.nadimak || guest?.nadimak || "Gost",
      avatar: me?.avatar || FALLBACK_AVATAR,
      uloga: me?.uloga || "gost",
      je_gost: !me,
      guest_id: guest?.guest_id || null,
      poslato_at: new Date().toISOString(),
    };
    renderMessage(optimisticMessage);
    porukeEl.scrollTop = porukeEl.scrollHeight;

    try {
      const res = await fetch(`/api/sobe/${encodeURIComponent(slug)}/poruke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      const temporary = porukeEl.querySelector(`[data-message-id="${optimisticId}"]`);
      if (!res.ok || !data.ok) {
        temporary?.remove();
        alert(data.error || "Poruka nije poslata.");
        return false;
      }
      temporary?.remove();
      if (data.poruka && Number(data.poruka.id) > lastMessageId) {
        renderMessage(data.poruka);
        porukeEl.scrollTop = porukeEl.scrollHeight;
      }
      return true;
    } catch {
      porukeEl.querySelector(`[data-message-id="${optimisticId}"]`)?.remove();
      alert("Nema veze sa serverom. Poruka nije poslata.");
      return false;
    }
  }

  async function uploadMedia(blobOrFile, filename) {
    const fd = new FormData();
    fd.append("file", blobOrFile, filename);
    const res = await fetch("/api/upload-media", { method: "POST", credentials: "same-origin", body: fd });
    if (!res.ok) return null;
    const data = await res.json();
    return data.url || null;
  }

  async function loadRoom() {
    const res = await fetch(`/api/sobe/${encodeURIComponent(slug)}/poruke`, { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.ok) { applyRoomData(data); await loadKickedUsers(); }
  }

  async function pollNewMessages() {
    if (pollBusy || document.hidden) return;
    pollBusy = true;
    try {
      const res = await fetch(`/api/sobe/${encodeURIComponent(slug)}/poruke?after=${lastMessageId}&touch=1`, { credentials: "same-origin", cache: "no-store" });
      if (res.status === 403) {
        const blocked = await res.json().catch(() => ({}));
        if (blocked.code === "IZBACEN_IZ_SOBE" && !kickedOut) {
          kickedOut = true;
          if (pollTimer) clearInterval(pollTimer);
          if (form) {
            for (const control of form.querySelectorAll("button, input, textarea")) control.disabled = true;
          }
          alert("Izbačen si iz ove sobe. Bićeš vraćen na spisak soba.");
          window.location.replace("/javne_sobe/");
        }
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.ok) return;
      const beforeBottom = porukeEl.scrollHeight - porukeEl.scrollTop - porukeEl.clientHeight < 80;

      // Osveži stanje prijave i kada se korisnik prijavi dok je soba otvorena.
      if (Object.prototype.hasOwnProperty.call(data, "me")) {
        me = data.me || null;
        if (napomenaEl) napomenaEl.hidden = Boolean(me);
        if (opisEl) {
          opisEl.textContent = `${data.soba?.opis || "Javni čet"} • ${me?.nadimak || guest?.nadimak || "Gost"}`;
        }
      }

      for (const m of data.poruke || []) {
        if (!porukeEl.querySelector(`[data-message-id="${Number(m.id)}"]`)) renderMessage(m);
      }
      if (Array.isArray(data.clanovi)) renderMembers(data.clanovi);
      await loadKickedUsers();

      if (data.poruke?.length && beforeBottom) porukeEl.scrollTop = porukeEl.scrollHeight;
    } catch (err) { console.warn("Room update failed:", err); }
    finally { pollBusy = false; }
  }

  textarea?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      form?.requestSubmit();
    }
  });

  function composerText() {
    if (!textarea) return "";
    const parts = [];
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(node.nodeValue || "");
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches("img[data-sticker]")) {
        const url = node.getAttribute("data-sticker") || "";
        if (/^https:\/\/img\.glittergfx\.com\/pixel\//i.test(url)) {
          parts.push(`[[sticker:${url}]]`);
        }
        return;
      }
      if (node.tagName === "BR") {
        parts.push("\\n");
        return;
      }
      for (const child of node.childNodes) walk(child);
      if (node.tagName === "DIV" || node.tagName === "P") parts.push("\\n");
    };
    for (const child of textarea.childNodes) walk(child);
    return parts.join("").replace(/\\n+$/, "").trim();
  }

  function insertStickerAtCursor(url) {
    if (!textarea) return;
    textarea.focus();
    const img = document.createElement("img");
    img.src = url;
    img.alt = "Pixel nalepnica";
    img.dataset.sticker = url;
    img.contentEditable = "false";
    img.draggable = false;
    img.style.cssText = "display:inline-block;width:34px;height:34px;object-fit:contain;vertical-align:middle;margin:0 2px;";
    const selection = window.getSelection();
    let range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (!range || !textarea.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(textarea);
      range.collapse(false);
    }
    range.deleteContents();
    range.insertNode(img);
    const spacer = document.createTextNode("\\u00a0");
    img.after(spacer);
    range = document.createRange();
    range.setStartAfter(spacer);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // Prilog se prvo priprema, a šalje tek zajedno sa porukom.
  let pendingAttachment = null;
  const attachmentPreview = document.createElement("div");
  attachmentPreview.className = "soba-attachment-preview";
  attachmentPreview.hidden = true;
  attachmentPreview.style.cssText = "align-items:center;gap:10px;padding:7px 10px;margin:8px 0;border:1px dashed #8aa8c4;background:#fff;font-size:13px;";
  const attachmentLabel = document.createElement("span");
  attachmentLabel.style.flex = "1";
  const removeAttachmentBtn = document.createElement("button");
  removeAttachmentBtn.type = "button";
  removeAttachmentBtn.textContent = "Ukloni";
  removeAttachmentBtn.className = "viber-btn-secondary";
  attachmentPreview.append(attachmentLabel, removeAttachmentBtn);
  form?.querySelector(".soba-composer-actions")?.before(attachmentPreview);

  function clearPendingAttachment() {
    pendingAttachment = null;
    attachmentPreview.hidden = true;
    attachmentPreview.style.display = "none";
    attachmentLabel.textContent = "";
  }

  function setPendingAttachment(url, kind, filename) {
    pendingAttachment = { url, kind, filename };
    attachmentLabel.textContent = `Prilog spreman: ${filename || (kind === "audio" ? "Glasovna poruka" : kind === "video" ? "Video" : "Slika")} — biće poslat uz poruku.`;
    attachmentPreview.hidden = false;
    attachmentPreview.style.display = "flex";
  }

  removeAttachmentBtn.addEventListener("click", clearPendingAttachment);

  function insertAtCursor(value) {
    if (!textarea) return;
    textarea.focus();
    document.execCommand("insertText", false, value);
  }



  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const tekst = composerText();
    if (!tekst && !pendingAttachment) return;
    const payload = pendingAttachment
      ? { vrsta: pendingAttachment.kind, media_url: pendingAttachment.url, sadrzaj_tekst: tekst }
      : { vrsta: "tekst", sadrzaj_tekst: tekst };
    const sent = await sendRoomMessage(payload);
    if (sent) {
      textarea.replaceChildren();
      clearPendingAttachment();
    }
  });

  stickerBtn?.addEventListener("click", () => {
    stickerTray.hidden = !stickerTray.hidden;
  });

  stickerTray?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sticker]");
    if (!btn) return;
    const stickerUrl = String(btn.dataset.sticker || "");
    if (!/^https:\/\//i.test(stickerUrl)) return;
    insertStickerAtCursor(stickerUrl);
    stickerTray.hidden = true;
  });

  recordBtn?.addEventListener("click", async () => {
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
      recordBtn.classList.remove("recording");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => audioChunks.push(e.data);
      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunks, { type: "audio/webm" });
        const url = await uploadMedia(blob, `soba-glas-${Date.now()}.webm`);
        if (url) setPendingAttachment(url, "audio", "Glasovna poruka");
        else alert("Glasovna poruka nije sačuvana. Pokušaj ponovo.");
      };
      mediaRecorder.start();
      recordBtn.classList.add("recording");
      recordBtn.title = "Zaustavi snimanje";
    } catch {
      alert("Ne mogu da pristupim mikrofonu. Dozvoli pristup mikrofonu pa pokušaj ponovo.");
    }
  });

  imageBtn?.addEventListener("click", () => imageInput?.click());
  videoBtn?.addEventListener("click", () => videoInput?.click());

  imageInput?.addEventListener("change", async () => {
    const file = imageInput.files?.[0];
    if (!file) return;
    const url = await uploadMedia(file, file.name || `soba-slika-${Date.now()}`);
    if (url) setPendingAttachment(url, "tekst", file.name || "Slika");
    else alert("Slika nije dodata. Pokušaj ponovo.");
    imageInput.value = "";
  });

  videoInput?.addEventListener("change", async () => {
    const file = videoInput.files?.[0];
    if (!file) return;
    const url = await uploadMedia(file, file.name || `soba-video-${Date.now()}.mp4`);
    if (url) setPendingAttachment(url, "video", file.name || "Video");
    else alert("Video nije dodat. Pokušaj ponovo.");
    videoInput.value = "";
  });

  pollTimer = setInterval(pollNewMessages, 1000);

  function leaveRoom() {
    const url = `/api/sobe/${encodeURIComponent(slug)}/napusti`;
    if (navigator.sendBeacon) {
      navigator.sendBeacon(url, new Blob([], { type: "application/octet-stream" }));
    } else {
      fetch(url, { method: "POST", credentials: "same-origin", keepalive: true }).catch(() => {});
    }
  }

  window.addEventListener("pagehide", () => {
    if (pollTimer) clearInterval(pollTimer);
    leaveRoom();
  });

  if (!hydrateRoomFromSsr()) {
    loadRoom();
  }
})();