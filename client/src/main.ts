import "./ui/initial.css";

if (
  location.pathname === "/tickets" &&
  (
    await fetch("/api/tickets")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
  )?.standalone === true
) {
  void import("./tickets/app").then(({ mount }) =>
    mount(false, document.getElementById("root")!, false),
  );
} else {
  void import("./taxi");
}
