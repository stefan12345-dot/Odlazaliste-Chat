(function () {
  const listaEl = document.getElementById("zp-lista");
  const osveziBtn = document.getElementById("zp-osvezi");

  function escapeText(str) {
    const div = document.createElement("div");
    div.textContent = String(str ?? "");
    return div.innerHTML;
  }

  async function resolveReport(id, akcija, dani = 3) {
    const res = await fetch(`/api/mod/prijave/${id}/resi`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ akcija, dani }),
    });
    if (res.ok) {
      await loadReports();
    }
  }

  async function loadReports() {
    if (!listaEl) return;

    const res = await fetch("/api/mod/prijave", {
      credentials: "same-origin",
      cache: "no-store",
    });

    if (!res.ok) {
      listaEl.textContent = "Nemaš dozvolu za pregled prijava.";
      return;
    }

    const data = await res.json().catch(() => ({}));
    const prijave = data.prijave || [];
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
      card.style.background = "rgba(255,255,255,0.9)";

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
        <div style="font-size:12px;opacity:.85;margin-top:4px;">
          Poruka: ${escapeText(pr.sadrzaj_snapshot || "-")}
        </div>
        <div style="font-size:11px;opacity:.75;margin-top:4px;">
          Opomene: ${opomene}${suspInfo}
        </div>
      `;

      if (pr.status === "otvorena") {
        const actions = document.createElement("div");
        actions.style.display = "flex";
        actions.style.gap = "8px";
        actions.style.flexWrap = "wrap";
        actions.style.marginTop = "10px";

        const warnBtn = document.createElement("button");
        warnBtn.type = "button";
        warnBtn.textContent = "Opomena";
        warnBtn.addEventListener("click", () => resolveReport(pr.id, "opomena"));

        const suspBtn = document.createElement("button");
        suspBtn.type = "button";
        suspBtn.textContent = "Suspenduj (dani)";
        suspBtn.addEventListener("click", () => {
          const dani = Number(prompt("Koliko dana suspenzije?", "3") || "3");
          resolveReport(pr.id, "suspenzija", dani);
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.textContent = "Obriši nalog";
        delBtn.addEventListener("click", () => {
          if (confirm("Trajno obrisati nalog korisnika?")) {
            resolveReport(pr.id, "brisanje");
          }
        });

        const rejBtn = document.createElement("button");
        rejBtn.type = "button";
        rejBtn.textContent = "Odbaci";
        rejBtn.addEventListener("click", () => resolveReport(pr.id, "odbaci"));

        actions.append(warnBtn, suspBtn, delBtn, rejBtn);
        card.appendChild(actions);
      }

      listaEl.appendChild(card);
    }
  }

  osveziBtn?.addEventListener("click", loadReports);
  loadReports();
})();