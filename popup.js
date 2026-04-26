async function load() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const list = document.getElementById("highlightList");
  const counter = document.getElementById("count");
  const empty = document.getElementById("empty");
  list.innerHTML = "";

  if (!tab || !tab.url) {
    counter.textContent = "";
    empty.hidden = false;
    return;
  }

  const data = await chrome.storage.local.get([tab.url]);
  const raw = data[tab.url] || [];
  const highlights = raw.map(h => (typeof h === "string"
    ? { id: null, text: h, color: "#ffeb3b", note: "", legacy: true }
    : { color: "#ffeb3b", note: "", ...h }));

  if (highlights.length === 0) {
    counter.textContent = "";
    empty.hidden = false;
    return;
  }

  empty.hidden = true;
  counter.textContent = `${highlights.length} highlight${highlights.length > 1 ? "s" : ""} on this page`;

  for (const h of highlights) {
    const li = document.createElement("li");

    const main = document.createElement("div");
    main.className = "main";

    const text = document.createElement("span");
    text.className = "text";
    text.textContent = h.text;
    text.title = h.text;
    text.style.backgroundColor = h.color;
    main.appendChild(text);

    if (h.note) {
      const noteToggle = document.createElement("button");
      noteToggle.className = "note-toggle";
      noteToggle.textContent = "📝";
      noteToggle.title = "Show note";
      const noteBox = document.createElement("div");
      noteBox.className = "note-box";
      noteBox.textContent = h.note;
      noteBox.hidden = true;
      noteToggle.addEventListener("click", () => {
        noteBox.hidden = !noteBox.hidden;
      });
      main.appendChild(noteToggle);
      li.appendChild(main);
      li.appendChild(noteBox);
    } else {
      li.appendChild(main);
    }

    const remove = document.createElement("button");
    remove.className = "remove";
    remove.textContent = "✕";
    remove.title = "Remove highlight";
    remove.addEventListener("click", async () => {
      if (h.legacy || !h.id) {
        const updated = (data[tab.url] || []).filter(x => (typeof x === "string" ? x !== h.text : false));
        await chrome.storage.local.set({ [tab.url]: updated });
      } else {
        try {
          await chrome.tabs.sendMessage(tab.id, { type: "REMOVE_HIGHLIGHT", id: h.id });
        } catch {
          const updated = (data[tab.url] || []).filter(x => x.id !== h.id);
          await chrome.storage.local.set({ [tab.url]: updated });
        }
      }
      load();
    });
    main.appendChild(remove);

    list.appendChild(li);
  }
}

load();
