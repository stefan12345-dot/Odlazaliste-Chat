(function () {
  const FALLBACK_AVATAR =
    "https://img.magnific.com/free-vector/user-blue-gradient_78370-4692.jpg?semt=ais_hybrid&w=740&q=80";

  const chatListEl = document.getElementById("chat-list");
  const searchEl = document.getElementById("search-chats");
  const peerAvatarEl = document.getElementById("peer-avatar");
  const peerNameEl = document.getElementById("peer-name");
  const peerStatusEl = document.getElementById("peer-status");
  const messagesBox = document.getElementById("messages-box");

  const stickerBtn = document.getElementById("sticker-btn");
  const stickerTray = document.getElementById("sticker-tray");
  const recordBtn = document.getElementById("record-btn");
  const videoInput = document.getElementById("video-input");
  const imageInput = document.getElementById("image-input");
  const imageBtn = document.getElementById("image-btn");
  const videoBtn = document.getElementById("video-btn");
  const form = document.getElementById("message-form");
  const attachmentPreview = document.getElementById("attachment-preview");
  const attachmentLabel = document.getElementById("attachment-label");
  const removeAttachmentBtn = document.getElementById("remove-attachment");
  const msgInput = document.getElementById("msg-input");

  const openModalBtn = document.getElementById("open-contact-modal");
  const modalEl = document.getElementById("contact-modal");
  const closeModalBtn = document.getElementById("close-contact-modal");
  const cancelModalBtn = document.getElementById("cancel-contact-modal");
  const contactForm = document.getElementById("contact-form");
  const contactQuery = document.getElementById("contact-query");
  const contactError = document.getElementById("contact-error");

  let chats = [];
  let activePeer = null;
  let mediaRecorder = null;
  let audioChunks = [];
  let pendingAttachment = null;
  let lastMessageId = 0;
  let privatePollTimer = null;
  let chatListPollTimer = null;
  let privatePollBusy = false;
  let myAvatar = FALLBACK_AVATAR;
  fetch("/api/me", { credentials: "same-origin", cache: "no-store" }).then(r => r.json()).then(d => { if (d.user?.avatar) { myAvatar = d.user.avatar; document.querySelectorAll(".viber-msg.outgoing .viber-message-avatar").forEach(img => { img.src = myAvatar; }); } }).catch(() => {});

  function syncComposerState() {
    const enabled = Boolean(activePeer);
    if (msgInput) {
      msgInput.disabled = !enabled;
      msgInput.dataset.placeholder = enabled
        ? `Napiši poruku za ${activePeer.nadimak}...`
        : "Prvo izaberi ili dodaj kontakt...";
    }
    if (stickerBtn) stickerBtn.disabled = !enabled;
    if (recordBtn) recordBtn.disabled = !enabled;
    if (videoInput) videoInput.disabled = !enabled;
    if (imageInput) imageInput.disabled = !enabled;
    if (imageBtn) imageBtn.disabled = !enabled;
    if (videoBtn) videoBtn.disabled = !enabled;
    const sendBtn = form?.querySelector(".viber-send-btn");
    if (sendBtn) sendBtn.disabled = !enabled;

    if (!enabled && stickerTray) {
      stickerTray.hidden = true;
      stickerBtn?.classList.remove("active");
      clearPendingAttachment();
    }
  }

  function showError(msg) {
    if (!contactError) return;
    contactError.textContent = msg;
    contactError.hidden = false;
  }

  function closeModal() {
    if (!modalEl) return;
    modalEl.hidden = true;
    if (contactError) contactError.hidden = true;
    contactForm?.reset();
  }

  function openModal() {
    if (!modalEl) return;
    modalEl.hidden = false;
    if (contactError) contactError.hidden = true;
    contactQuery?.focus();
  }

  openModalBtn?.addEventListener("click", openModal);
  closeModalBtn?.addEventListener("click", closeModal);
  cancelModalBtn?.addEventListener("click", closeModal);
  modalEl?.addEventListener("click", (e) => {
    if (e.target === modalEl) closeModal();
  });

  stickerBtn?.addEventListener("click", () => {
    if (!stickerTray || !activePeer) return;
    stickerTray.hidden = !stickerTray.hidden;
    stickerBtn.classList.toggle("active", !stickerTray.hidden);
  });

  function previewLabel(raw) {
    if (!raw) return "Nema poruka još";
    if (raw.startsWith("nalepnica:")) return "Nalepnica";
    if (raw.startsWith("audio:")) return "Glasovna poruka";
    if (raw.startsWith("video:")) return "Video poruka";
    return raw.replace(/^tekst:/, "") || "Poruka";
  }

  function renderChats(filter = "") {
    if (!chatListEl) return;
    const q = filter.trim().toLowerCase();
    const filtered = chats.filter((c) => {
      if (!q) return true;
      return (
        String(c.nadimak).toLowerCase().includes(q) ||
        String(c.peer_id) === q
      );
    });

    chatListEl.innerHTML = "";
    for (const c of filtered) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "viber-chat-item" + (activePeer && activePeer.id === c.peer_id ? " active" : "");

      const img = document.createElement("img");
      img.src = c.avatar || FALLBACK_AVATAR;
      img.alt = c.nadimak;
      img.referrerPolicy = "no-referrer";

      const meta = document.createElement("div");
      meta.className = "viber-chat-meta";

      const name = document.createElement("span");
      name.className = "viber-chat-name";
      name.textContent = `${c.nadimak} `;
      const small = document.createElement("small");
      small.textContent = `#${c.korisnicki_id || c.peer_id}`;
      name.appendChild(small);

      const prev = document.createElement("span");
      prev.className = "viber-chat-preview";
      prev.textContent = previewLabel(c.poslednja_raw);

      meta.append(name, prev);
      btn.append(img, meta);

      btn.addEventListener("click", () => {
        selectPeer({
          id: c.peer_id,
          nadimak: c.nadimak,
          avatar: c.avatar || FALLBACK_AVATAR,
          korisnicki_id: c.korisnicki_id || String(c.peer_id),
        });
      });

      chatListEl.appendChild(btn);
    }
  }

  function clearPendingAttachment() {
    pendingAttachment = null;
    if (attachmentPreview) attachmentPreview.hidden = true;
    if (attachmentLabel) attachmentLabel.textContent = "";
  }

  function setPendingAttachment(url, kind, filename) {
    pendingAttachment = { url, kind, filename };
    if (attachmentLabel) attachmentLabel.textContent = "Prilog spreman: " + (filename || kind) + " — biće poslat uz poruku.";
    if (attachmentPreview) attachmentPreview.hidden = false;
  }

  function composerText() {
    if (!msgInput) return "";
    const parts = [];
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) { parts.push(node.nodeValue || ""); return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches("img[data-sticker]")) {
        const url = node.getAttribute("data-sticker") || "";
        if (/^https:\/\/img\.glittergfx\.com\/pixel\//i.test(url)) parts.push("[[sticker:" + url + "]]");
        return;
      }
      if (node.tagName === "BR") { parts.push("\n"); return; }
      for (const child of node.childNodes) walk(child);
      if (node.tagName === "DIV" || node.tagName === "P") parts.push("\n");
    };
    for (const child of msgInput.childNodes) walk(child);
    return parts.join("").replace(/\n+$/, "").trim();
  }

  function insertStickerAtCursor(url) {
    if (!msgInput) return;
    msgInput.focus();
    const img = document.createElement("img");
    img.src = url; img.alt = "Pixel nalepnica"; img.dataset.sticker = url;
    img.contentEditable = "false"; img.draggable = false;
    img.style.cssText = "display:inline-block;width:34px;height:34px;object-fit:contain;vertical-align:middle;margin:0 2px;";
    const selection = window.getSelection();
    let range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (!range || !msgInput.contains(range.commonAncestorContainer)) {
      range = document.createRange(); range.selectNodeContents(msgInput); range.collapse(false);
    }
    range.deleteContents(); range.insertNode(img);
    const spacer = document.createTextNode("\u00a0");
    img.after(spacer);
    range = document.createRange(); range.setStartAfter(spacer); range.collapse(true);
    selection.removeAllRanges(); selection.addRange(range);
  }

  function renderTextWithStickers(container, value) {
    const pattern = /\[\[sticker:(https:\/\/img\.glittergfx\.com\/pixel\/[^\]\s]+)\]\]/gi;
    let cursor = 0, match;
    while ((match = pattern.exec(value || "")) !== null) {
      container.appendChild(document.createTextNode(value.slice(cursor, match.index)));
      const img = document.createElement("img");
      img.src = match[1]; img.alt = "Pixel nalepnica"; img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.style.cssText = "display:inline-block;width:42px;height:42px;object-fit:contain;vertical-align:middle;margin:0 2px;";
      container.appendChild(img); cursor = match.index + match[0].length;
    }
    container.appendChild(document.createTextNode((value || "").slice(cursor)));
  }

  function appendBubble({ id, side, vrsta, tekst, mediaUrl, procitano, avatar }) {
    if (!messagesBox) return;
    const wrap = document.createElement("div");
    wrap.className = `viber-msg ${side}`;

    const avatarImg = document.createElement("img");
    avatarImg.className = "viber-message-avatar";
    avatarImg.src = avatar || (side === "incoming" ? activePeer?.avatar : myAvatar) || FALLBACK_AVATAR;
    avatarImg.alt = "";
    avatarImg.referrerPolicy = "no-referrer";
    avatarImg.loading = "lazy";

    const bubble = document.createElement("div");
    bubble.className = "viber-bubble";

    if (vrsta === "nalepnica") {
      bubble.classList.add("sticker");
      const img = document.createElement("img");
      img.src = mediaUrl;
      img.alt = "Nalepnica";
      bubble.appendChild(img);
    } else if (vrsta === "tekst" && mediaUrl) {
      const img = document.createElement("img");
      img.src = mediaUrl; img.alt = "Slika"; img.loading = "lazy";
      img.style.cssText = "display:block;max-width:min(280px,100%);max-height:300px;object-fit:contain;border-radius:5px;";
      bubble.appendChild(img);
    } else if (vrsta === "audio") {
      bubble.classList.add("media");
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.preload = "metadata";
      audio.src = mediaUrl;
      bubble.appendChild(audio);
    } else if (vrsta === "video") {
      bubble.classList.add("media");
      const video = document.createElement("video");
      video.controls = true;
      video.preload = "metadata";
      video.src = mediaUrl;
      bubble.appendChild(video);
    }

    if (tekst) {
      const p = document.createElement("p");
      renderTextWithStickers(p, tekst);
      bubble.appendChild(p);
    }

    const time = document.createElement("span");
    time.className = "viber-time";
    time.textContent = new Date().toTimeString().slice(0, 5);
    if (side === "outgoing") {
      const checks = document.createElement("i");
      checks.className = "fa-solid fa-check-double";
      if (procitano) checks.style.opacity = "1";
      time.appendChild(document.createTextNode(" "));
      time.appendChild(checks);
    }
    bubble.appendChild(time);

    if (side === "outgoing" && id) {
      const actions = document.createElement("div");
      actions.className = "viber-message-actions";
      const del = document.createElement("button");
      del.type = "button";
      del.className = "viber-delete-message";
      del.title = "Obriši moju poruku";
      del.setAttribute("aria-label", "Obriši moju poruku");
      del.innerHTML = '<i class="fa-solid fa-trash"></i>';
      del.addEventListener("click", () => deleteMessage(id, wrap));
      actions.appendChild(del);
      bubble.appendChild(actions);
    }

    wrap.dataset.messageId = id || "";
    if (side === "incoming") wrap.append(avatarImg, bubble);
    else wrap.append(bubble, avatarImg);
    messagesBox.appendChild(wrap);
    messagesBox.scrollTop = messagesBox.scrollHeight;
  }

  async function sendMessage(payload) {
    if (!activePeer) return null;
    const res = await fetch("/api/poruke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ primalac_id: activePeer.id, ...payload }),
    });
    if (!res.ok) return null;
    return res.json();
  }

  async function deleteMessage(id, element) {
    if (!id || !confirm("Da li želiš da obrišeš ovu poruku?")) return;
    try {
      const res = await fetch(`/api/poruke/${id}`, { method: "DELETE", credentials: "same-origin" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return alert(data.error || "Poruka nije obrisana.");
      element?.remove();
      await loadChats();
    } catch {
      alert("Greška u komunikaciji sa serverom.");
    }
  }

  async function uploadMedia(blobOrFile, filename) {
    try {
      const fd = new FormData();
      fd.append("file", blobOrFile, filename);
      const res = await fetch("/api/upload-media", {
        method: "POST",
        credentials: "same-origin",
        body: fd,
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.url || null;
    } catch {
      return null;
    }
  }

  async function selectPeer(peer) {
    activePeer = peer;
    lastMessageId = 0;
    if (messagesBox) messagesBox.innerHTML = "";
    syncComposerState();

    if (peerNameEl) peerNameEl.textContent = peer.nadimak;
    if (peerAvatarEl) peerAvatarEl.src = peer.avatar || FALLBACK_AVATAR;
    if (peerStatusEl) {
      peerStatusEl.innerHTML = `<i class="fa-solid fa-lock"></i> ID #${peer.korisnicki_id || peer.id} • privatni čet`;
    }
    renderChats(searchEl?.value || "");

    try {
      const selectedPeerId = Number(peer.id);
      const res = await fetch(`/api/poruke/${peer.id}`, { credentials: "same-origin", cache: "no-store" });
      if (!res.ok || Number(activePeer?.id) !== selectedPeerId) return;
      const data = await res.json();
      if (!messagesBox) return;
      messagesBox.innerHTML = "";
      lastMessageId = 0;
      for (const m of data.poruke || []) {
        appendBubble({
          id: m.id,
          side: Number(m.posiljalac_id) === Number(data.meId) ? "outgoing" : "incoming",
          vrsta: m.vrsta,
          tekst: m.sadrzaj_tekst,
          mediaUrl: m.media_url,
          procitano: m.procitano,
          avatar: m.avatar,
        });
        lastMessageId = Math.max(lastMessageId, Number(m.id) || 0);
      }
    } catch {
      // Ignoriši mrežnu grešku
    }
  }

  async function pollPrivateMessages() {
    if (privatePollBusy || document.hidden || !activePeer) return;
    privatePollBusy = true;
    const peerId = Number(activePeer.id);
    try {
      const res = await fetch(`/api/poruke/${peerId}?after=${lastMessageId}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok || Number(activePeer?.id) !== peerId) return;
      const data = await res.json();
      for (const m of data.poruke || []) {
        const id = Number(m.id);
        if (!id || id <= lastMessageId) continue;
        appendBubble({
          id,
          side: Number(m.posiljalac_id) === Number(data.meId) ? "outgoing" : "incoming",
          vrsta: m.vrsta,
          tekst: m.sadrzaj_tekst,
          mediaUrl: m.media_url,
          procitano: m.procitano,
          avatar: m.avatar,
        });
        lastMessageId = Math.max(lastMessageId, id);
      }
      if ((data.poruke || []).some(m => Number(m.posiljalac_id) !== Number(data.meId))) {
        loadChats();
      }
    } catch {
      // Sledeći ciklus ponavlja proveru.
    } finally {
      privatePollBusy = false;
    }
  }

  async function loadChats() {
    try {
      const res = await fetch("/api/razgovori", { credentials: "same-origin" });
      if (!res.ok) return;
      const data = await res.json();
      chats = data.razgovori || [];
      renderChats(searchEl?.value || "");
      const requestedPeerId = new URLSearchParams(window.location.search).get("sa");
      if (requestedPeerId && /^\d+$/.test(requestedPeerId)) {
        try {
          const lookup = await fetch(`/api/kontakti/trazi?q=${encodeURIComponent(requestedPeerId)}`, {
            credentials: "same-origin",
          });
          const peerData = await lookup.json();
          if (lookup.ok && peerData.ok && peerData.peer) {
            await selectPeer(peerData.peer);
            window.history.replaceState({}, "", "/moje_poruke/");
            return;
          }
        } catch {}
      }
      if (!activePeer && chats.length > 0) {
        const first = chats[0];
        await selectPeer({
          id: first.peer_id,
          nadimak: first.nadimak,
          avatar: first.avatar,
          korisnicki_id: first.korisnicki_id || String(first.peer_id),
        });
      } else if (!activePeer) {
        syncComposerState();
      }
    } catch {
      syncComposerState();
    }
  }

  contactForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (contactError) contactError.hidden = true;
    const q = contactQuery?.value.trim() || "";
    if (!q) return;

    try {
      const res = await fetch(`/api/kontakti/trazi?q=${encodeURIComponent(q)}`, {
        credentials: "same-origin",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.peer) {
        showError(data.error || "Korisnik nije pronađen ili nisi prijavljen.");
        return;
      }

      closeModal();
      await loadChats();
      await selectPeer(data.peer);
      msgInput?.focus();
    } catch {
      showError("Greška u komunikaciji sa serverom.");
    }
  });

  searchEl?.addEventListener("input", () => renderChats(searchEl.value));

  stickerTray?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sticker]");
    if (!btn || !activePeer) return;
    const url = String(btn.dataset.sticker || "");
    if (!/^https:\/\//i.test(url)) return;
    insertStickerAtCursor(url);
    stickerTray.hidden = true;
    stickerBtn?.classList.remove("active");
  });

  imageBtn?.addEventListener("click", () => imageInput?.click());
  videoBtn?.addEventListener("click", () => videoInput?.click());
  removeAttachmentBtn?.addEventListener("click", clearPendingAttachment);

  imageInput?.addEventListener("change", async () => {
    const file = imageInput.files?.[0];
    if (!file || !activePeer) return;
    const url = await uploadMedia(file, file.name || "slika");
    if (url) setPendingAttachment(url, "tekst", file.name || "Slika");
    else alert("Slika nije dodata. Pokušaj ponovo.");
    imageInput.value = "";
  });

  videoInput?.addEventListener("change", async () => {
    const file = videoInput.files?.[0];
    if (!file || !activePeer) return;
    const url = await uploadMedia(file, file.name || "video.mp4");
    if (url) setPendingAttachment(url, "video", file.name || "Video");
    else alert("Video nije dodat. Pokušaj ponovo.");
    videoInput.value = "";
  });

  recordBtn?.addEventListener("click", async () => {
    if (!activePeer) return;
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
        const savedUrl = await uploadMedia(blob, "glas-" + Date.now() + ".webm");
        if (savedUrl) setPendingAttachment(savedUrl, "audio", "Glasovna poruka");
        else alert("Glasovna poruka nije sačuvana. Pokušaj ponovo.");
      };
      mediaRecorder.start();
      recordBtn.classList.add("recording");
    } catch {
      // Mikrofon nije dozvoljen ili nije dostupan
    }
  });

  videoInput?.addEventListener("change", async () => {
    if (!activePeer) return;
    const file = videoInput.files?.[0];
    if (!file) return;
    const savedUrl = await uploadMedia(file, file.name || `video-${Date.now()}.mp4`);
    if (savedUrl) {
      const sent = await sendMessage({ vrsta: "video", media_url: savedUrl });
      if (sent?.id) {
        appendBubble({ id: sent.id, side: "outgoing", vrsta: "video", mediaUrl: savedUrl });
        lastMessageId = Math.max(lastMessageId, Number(sent.id) || 0);
      }
      await loadChats();
    }
    videoInput.value = "";
  });

  msgInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form?.requestSubmit(); }
  });

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activePeer || !msgInput) return;
    const tekst = composerText();
    if (!tekst && !pendingAttachment) return;
    const payload = pendingAttachment
      ? { vrsta: pendingAttachment.kind, media_url: pendingAttachment.url, sadrzaj_tekst: tekst }
      : { vrsta: "tekst", sadrzaj_tekst: tekst };
    const sent = await sendMessage(payload);
    if (!sent?.id) return alert("Poruka nije poslata. Pokušaj ponovo.");
    appendBubble({ id: sent.id, side: "outgoing", vrsta: payload.vrsta, tekst, mediaUrl: payload.media_url });
    lastMessageId = Math.max(lastMessageId, Number(sent.id) || 0);
    msgInput.replaceChildren();
    clearPendingAttachment();
    await loadChats();
  });

  syncComposerState();
  loadChats();
  privatePollTimer = setInterval(pollPrivateMessages, 1000);
  chatListPollTimer = setInterval(() => {
    if (!document.hidden) loadChats();
  }, 3000);
  window.addEventListener("pagehide", () => {
    if (privatePollTimer) clearInterval(privatePollTimer);
    if (chatListPollTimer) clearInterval(chatListPollTimer);
  });
})();