if (import.meta.env.MODE !== "pages") {
  const examples = document.querySelector<HTMLAnchorElement>("#examples");
  if (examples) examples.href = "https://dsiem.github.io/effective-analytics/";
}
