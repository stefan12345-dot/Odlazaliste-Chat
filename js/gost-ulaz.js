(() => {
  const form = document.getElementById("guest-entry-form");
  const input = document.getElementById("guest-nickname");
  const error = document.getElementById("guest-entry-error");
  if (!form || !input || !error) return;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const nadimak = input.value.trim().replace(/\\s+/g, " ");
    error.hidden = true;
    error.textContent = "";

    if (nadimak.length < 2 || nadimak.length > 24) {
      error.textContent = "Nadimak mora imati od 2 do 24 karaktera.";
      error.hidden = false;
      input.focus();
      return;
    }

    const button = form.querySelector('button[type="submit"]');
    if (button) {
      button.disabled = true;
      button.textContent = "Ulazim...";
    }

    try {
      const response = await fetch("/api/gost/ulazak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ nadimak }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok || !data.url) {
        throw new Error(data.error || "Nije moguće ući u sobu.");
      }
      window.location.assign(data.url);
    } catch (err) {
      error.textContent = err.message || "Greška pri ulasku u sobu.";
      error.hidden = false;
      if (button) {
        button.disabled = false;
        button.textContent = "Udji u sobu";
      }
    }
  });
})();
