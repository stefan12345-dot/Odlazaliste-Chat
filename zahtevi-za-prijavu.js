(function () {
  const listaEl = document.getElementById("zp-lista");
  const osveziBtn = document.getElementById("zp-osvezi");
  let busy = false;

  function escapeText(value) {
    const div = document.createElement("div");
    div.textContent = String(value ?? "");
    return div.innerHTML;
  }

  function showMessage(message, error = false) {
    let el = document.getElementById("zp-poruka");
    if (!el) {
      el = document.createElement("p");
      el.id = "zp-poruka";
      listaEl?.before(el);
    }
    el.textContent = message;
    el.style.color = error ? "#a00000" : "#17652b";
  }

  async function resolveReport(id, akcija, dani = 3) {
    if (busy) return;
    busy = true;
    const buttons = listaEl.querySelectorAll("button");
    buttons.forEach(button => button.disabled = true);
    showMessage("Obrađujem prijavu...");

    try {
      const res = await fetch(`/api/mod/prijave/${encodeURIComponent(id)}/resi`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({ akcija, dani }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Greška pri obradi prijave (HTTP ${res.status}).`);
      }
      await loadReports(true);
      showMessage("Prijava je uspešno obrađena.");
    } catch (error) {
      showMessage(error.message || "Ne mogu da obradim prijavu. Pokušaj ponovo.", true);
      buttons.forEach(button => button.disabled = false);
    } finally {
      busy = false;
    }
  }

  async function loadReports(force = false) {
    if (!listaEl || (busy && !force)) return;
    if (osveziBtn) osveziBtn.disabled = true;

    try {
      const res = await fetch("/api/mod/prijave", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Ne mogu da učitam prijave (HTTP ${res.status}).`);
      }

      const prijave = Array.isArray(data.prijave) ? data.prijave : [];
      listaEl.innerHTML = "";
      if (prijave.length === 0) {
        listaEl.textContent = "Nema prijava za tvoje sobe.";
        return;
      }

      for (const pr of prijave) {
        const card = document.createElement("article");
        card.style.border = "1px solid #8fc5eb";
        card.style.borderRadius = "8px";
        card.style.padding = "12px";

        const prijavljeni = pr.prijavljeni_nadimak || `#${pr.prijavljeni_id}`;
        const opomene = Number(pr.prijavljeni_opomene || 0);
        const suspInfo = pr.prijavljeni_suspendovan_do
          ? ` • Suspendovan do: ${escapeText(pr.prijavljeni_suspendovan_do)}`
          : "";

        card.innerHTML = `
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <strong>Soba: ${escapeText(pr.soba_slug || "-")} • Prijavljeni: ${escapeText(prijavljeni)}</strong>
            <span>Status: <b>${escapeText(pr.status)}</b></span>
          </div>
          <div style="font-size:13px;margin-top:6px;">
            Prijavio: ${escapeText(pr.prijavio_nadimak || "-")} • Razlog: ${escapeText(pr.razlog)}
          </div>
          <div style="font-size:12px;margin-top:4px;">
            Poruka: ${escapeText(pr.sadrzaj_snapshot || "-")}
          </div>
          <div style="font-size:11px;margin-top:4px;">
            Opomene: ${opomene}${suspInfo}
          </div>
        `;

        if (pr.status === "otvorena") {
          const actions = document.createElement("div");
          actions.style.display = "flex";
          actions.style.gap = "8px";
          actions.style.flexWrap = "wrap";
          actions.style.marginTop = "10px";

          const addButton = (label, action, confirmText) => {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = label;
            button.addEventListener("click", () => {
              if (!confirmText || confirm(confirmText)) resolveReport(pr.id, action);
            });
            actions.appendChild(button);
          };

          addButton("Opomena", "opomena");
          const suspBtn = document.createElement("button");
          suspBtn.type = "button";
          suspBtn.textContent = "Suspenduj (dani)";
          suspBtn.addEventListener("click", () => {
            const answer = prompt("Koliko dana suspenzije?", "3");
            if (answer === null) return;
            const days = Number(answer);
            if (!Number.isInteger(days) || days < 1 || days > 365) {
              showMessage("Unesi broj dana od 1 do 365.", true);
              return;
            }
            resolveReport(pr.id, "suspenzija", days);
          });
          actions.appendChild(suspBtn);
          addButton("Obriši nalog", "brisanje", "Trajno obrisati nalog korisnika?");
          addButton("Odbaci", "odbaci", "Odbaciti ovu prijavu?");
          card.appendChild(actions);
        }
        listaEl.appendChild(card);
      }
    } catch (error) {
      listaEl.textContent = error.message || "Greška pri učitavanju prijava.";
    } finally {
      if (osveziBtn) osveziBtn.disabled = false;
    }
  }

  osveziBtn?.addEventListener("click", loadReports);
  loadReports();
})();