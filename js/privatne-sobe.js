(() => {
  const page = document.body.dataset.privatePage;
  const status = document.getElementById("privatne-sobe-status");
  const form = document.querySelector(".privatne-sobe-form");
  const showStatus = (message, good = false) => {
    if (!status) return;
    status.hidden = false;
    status.textContent = message;
    status.style.color = good ? "#176333" : "#8b2525";
  };
  const request = async (url, options = {}) => {
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "Došlo je do greške.");
    return data;
  };

  if (page === "create" && form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = form.querySelector("button[type=submit]");
      const naziv = form.elements.naziv.value.trim();
      const sifra = form.elements.sifra.value;
      button.disabled = true;
      try {
        const data = await request("/api/privatne-sobe", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ naziv, sifra })
        });
        showStatus("Privatna grupa je napravljena! Otvaram je…", true);
        location.href = data.url;
      } catch (error) { showStatus(error.message); }
      finally { button.disabled = false; }
    });
  }

  if (page === "join" && form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const data = await request("/api/privatne-sobe/pridruzi-se", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sifra: form.elements.sifra.value })
        });
        showStatus("Uspešno si se pridružio grupi. Otvaram je…", true);
        location.href = data.url;
      } catch (error) { showStatus(error.message); }
      finally { button.disabled = false; }
    });
  }

  if (page === "list") {
    const list = document.getElementById("privatne-sobe-lista");
    let busy = false;
    const makeInput = (labelText, name, value, placeholder = "") => {
      const label = document.createElement("label"); label.textContent = labelText;
      const input = document.createElement("input"); input.name = name; input.value = value || ""; input.placeholder = placeholder;
      if (name === "sifra") input.type = "password";
      else input.type = "text";
      label.appendChild(input); return label;
    };
    const load = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const data = await request("/api/privatne-sobe");
        if (list.contains(document.activeElement)) return;
        list.replaceChildren();
        if (!data.sobe.length) {
          const empty = document.createElement("div"); empty.className = "privatne-sobe-prazno";
          empty.textContent = "Još nemaš privatnih grupa. Napravi novu ili se pridruži postojećoj pomoću tajne šifre.";
          list.appendChild(empty);
        }
        for (const room of data.sobe) {
          const card = document.createElement("article"); card.className = "privatna-soba-kartica";
          const title = document.createElement("h2"); title.textContent = room.naziv;
          const desc = document.createElement("p"); desc.textContent = room.vlasnik ? "Tvoja grupa" : "Pridruženi član";
          const link = document.createElement("a"); link.className = "privatne-sobe-btn"; link.href = "/javne_sobe/" + encodeURIComponent(room.slug) + "/"; link.textContent = "Otvori grupu";
          card.append(title, desc, link);
          if (room.vlasnik) {
            const edit = document.createElement("form"); edit.className = "privatna-soba-izmena"; edit.dataset.slug = room.slug;
            edit.append(makeInput("Ime grupe", "naziv", room.naziv));
            edit.append(makeInput("Nova tajna šifra (ostavi prazno ako je ne menjaš)", "sifra", "", "Unesi novu šifru ili ostavi prazno"));
            const save = document.createElement("button"); save.type = "submit"; save.className = "privatne-sobe-btn"; save.textContent = "Sačuvaj izmene";
            const remove = document.createElement("button"); remove.type = "button"; remove.className = "privatne-sobe-btn privatna-soba-obrisi"; remove.dataset.slug = room.slug; remove.textContent = "Obriši grupu";
            edit.append(save, remove); card.appendChild(edit);
          }
          list.appendChild(card);
        }
        if (status) status.hidden = true;
      } catch (error) { showStatus(error.message); }
      finally { busy = false; }
    };
    list.addEventListener("submit", async (event) => {
      const form = event.target.closest(".privatna-soba-izmena");
      if (!form) return;
      event.preventDefault();
      const button = form.querySelector("button[type=submit]"); button.disabled = true;
      try {
        await request("/api/privatne-sobe/" + encodeURIComponent(form.dataset.slug), {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ naziv: form.elements.naziv.value.trim(), sifra: form.elements.sifra.value })
        });
        showStatus("Izmene privatne grupe su sačuvane.", true);
        await load();
      } catch (error) { showStatus(error.message); }
      finally { button.disabled = false; }
    });
    list.addEventListener("click", async (event) => {
      const button = event.target.closest(".privatna-soba-obrisi");
      if (!button) return;
      const slug = button.dataset.slug;
      if (!confirm("Da li sigurno želiš da obrišeš ovu grupu? Biće obrisane i sve poruke i članstvo. Ova radnja ne može da se poništi.")) return;
      button.disabled = true;
      try {
        await request("/api/privatne-sobe/" + encodeURIComponent(slug), { method: "DELETE" });
        showStatus("Privatna grupa je obrisana.", true);
        await load();
      } catch (error) { showStatus(error.message); button.disabled = false; }
    });
    load();
    const timer = setInterval(load, 3000);
    window.addEventListener("pagehide", () => clearInterval(timer), { once: true });
  }
})();