// Runs only on the hub's same-origin copy of the issuer portal. Both a fresh
// login and session restoration make the account section visible.
(() => {
  const account = document.getElementById("account");
  const link = document.getElementById("open-app");
  if (!account || !link || location.pathname !== "/api/security-v2/portal") return;

  const target = decodeURIComponent(document.currentScript.dataset.return);
  let revision = 0;

  async function accountChanged() {
    const current = ++revision;
    if (account.hidden) return;

    link.href = target || "/";
    link.hidden = false;
    // Keep direct management visits and enrollment dialogs in the portal.
    if (!target || location.hash) return;

    const accepted = await fetch("/api/security-v2/app-session", {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    }).then(response => response.status === 204, () => false);
    if (current !== revision || account.hidden || location.hash) return;
    if (accepted) {
      location.replace(target);
      return;
    }
    const status = document.getElementById("status");
    if (status) {
      status.dataset.error = "true";
      status.textContent = "Life сессийг баталгаажуулж чадсангүй. «Life-ийг нээх» товчоор дахин оролдоно уу.";
    }
  }

  new MutationObserver(accountChanged).observe(account, { attributes: true, attributeFilter: ["hidden"] });
  void accountChanged();
})();
