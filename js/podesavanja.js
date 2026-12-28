(function () {
  const form = document.getElementById("settings-form");
  const avatarPreview = document.getElementById("avatar-preview");
  const avatarFile = document.getElementById("avatar-file");
  const avatarStatus = document.getElementById("avatar-status");
  const status = document.getElementById("settings-status");
  const saveButton = document.getElementById("save-settings");
  const nickInput = document.getElementById("nadimak");
  const idInput = document.getElementById("korisnicki-id");
  const nickStatus = document.getElementById("nadimak-status");
  const idStatus = document.getElementById("id-status");
  const currentPassword = document.getElementById("trenutna-sifra");
  const newPassword = document.getElementById("nova-sifra");
  const repeatPassword = document.getElementById("ponovi-sifru");
  const fallback = "https://img.magnific.com/free-vector/user-blue-gradient_78370-4692.jpg?semt=ais_hybrid&w=740&q=80";
  let initial = null;
  let nickTimer = null;
  let idTimer = null;
  let nickState = "checking";
  let idState = "checking";

  function message(el, text, kind) {
    el.textContent = text || "";
    el.dataset.state = kind || "";
  }

  async function loadSettings() {
    try {
      const response = await fetch("/api/podesavanja", { credentials: "same-origin", cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        if (response.status === 401) location.href = "/prijavi_se/";
        throw new Error(data.error || "Podešavanja nisu učitana.");
      }
      initial = data.user;
      document.getElementById("ime").value = initial.ime || "";
      nickInput.value = initial.nadimak || "";
      idInput.value = initial.korisnicki_id || "";
      document.getElementById("datum-rodjenja").value = initial.datum_rodjenja || "";
      avatarPreview.src = initial.avatar || fallback;
      checkAvailability();
    } catch (error) {
      message(status, error.message || "Greška pri učitavanju.", "error");
    }
  }

  async function checkField(url, el, label, setter) {
    message(el, "Proveravam u bazi…", "checking");
    setter("checking");
    try {
      const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Provera nije uspela.");
      const value = data[label];
      setter(value || "slobodan");
      message(el, value === "zauzet" ? "Ovaj podatak je već zauzet." : "Slobodno je.", value === "zauzet" ? "error" : "success");
    } catch {
      setter("error");
      message(el, "Nije moguće proveriti trenutno. Pokušaj ponovo.", "error");
    }
  }

  function checkAvailability() {
    clearTimeout(nickTimer);
    clearTimeout(idTimer);
    const nick = nickInput.value.trim();
    const userId = idInput.value.trim();
    if (nick.length >= 2 && (!initial || nick.toLowerCase() !== initial.nadimak.toLowerCase())) {
      nickTimer = setTimeout(() => checkField("/api/podesavanja/provera?nadimak=" + encodeURIComponent(nick), nickStatus, "nadimak", value => nickState = value), 300);
    } else {
      nickState = "slobodan";
      message(nickStatus, nick.length < 2 ? "Nadimak mora imati najmanje 2 karaktera." : "Koristiš svoj trenutni nadimak.", nick.length < 2 ? "error" : "success");
    }
    if (/^\d{4,12}$/.test(userId) && (!initial || userId !== initial.korisnicki_id)) {
      idTimer = setTimeout(() => checkField("/api/podesavanja/provera?korisnicki_id=" + encodeURIComponent(userId), idStatus, "korisnicki_id", value => idState = value), 300);
    } else {
      idState = /^\d{4,12}$/.test(userId) ? "slobodan" : "invalid";
      message(idStatus, idState === "invalid" ? "ID mora imati 4–12 cifara." : "Koristiš svoj trenutni ID.", idState === "invalid" ? "error" : "success");
    }
  }

  nickInput.addEventListener("input", checkAvailability);
  idInput.addEventListener("input", checkAvailability);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    message(status, "", "");
    if (nickState === "zauzet" || idState === "zauzet") {
      message(status, "Nadimak ili ID je već zauzet. Izaberi drugi.", "error");
      return;
    }
    if (nickState === "checking" || idState === "checking" || nickState === "error" || idState === "error") {
      message(status, "Sačekaj da se završi provera nadimka i ID-ja.", "error");
      return;
    }
    if (newPassword.value && newPassword.value !== repeatPassword.value) {
      message(status, "Nova šifra i ponovljena šifra se ne podudaraju.", "error");
      repeatPassword.focus();
      return;
    }
    saveButton.disabled = true;
    saveButton.textContent = "Čuvam…";
    try {
      const response = await fetch("/api/podesavanja", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ime: document.getElementById("ime").value,
          nadimak: nickInput.value,
          korisnicki_id: idInput.value,
          datum_rodjenja: document.getElementById("datum-rodjenja").value,
          trenutna_sifra: currentPassword.value,
          nova_sifra: newPassword.value
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Izmene nisu sačuvane.");
      message(status, "Podešavanja su uspešno sačuvana.", "success");
      currentPassword.value = "";
      newPassword.value = "";
      repeatPassword.value = "";
      setTimeout(() => location.reload(), 650);
    } catch (error) {
      message(status, error.message || "Greška pri čuvanju.", "error");
    } finally {
      saveButton.disabled = false;
      saveButton.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Sačuvaj izmene';
    }
  });

  avatarFile.addEventListener("change", async () => {
    const file = avatarFile.files && avatarFile.files[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/gif", "image/webp"].includes(file.type)) {
      message(avatarStatus, "Izaberi JPG, PNG, GIF ili WEBP sliku.", "error");
      avatarFile.value = "";
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      message(avatarStatus, "Slika je veća od 4 MB.", "error");
      avatarFile.value = "";
      return;
    }
    avatarPreview.src = URL.createObjectURL(file);
    message(avatarStatus, "Postavljam sliku…", "checking");
    const formData = new FormData();
    formData.append("avatar", file);
    try {
      const response = await fetch("/api/upload-avatar", { method: "POST", credentials: "same-origin", body: formData });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Slika nije postavljena.");
      message(avatarStatus, "Profilna slika je sačuvana.", "success");
      setTimeout(() => location.reload(), 500);
    } catch (error) {
      avatarPreview.src = initial?.avatar || fallback;
      message(avatarStatus, error.message || "Greška pri postavljanju slike.", "error");
    } finally {
      avatarFile.value = "";
    }
  });

  loadSettings();
})();