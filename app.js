/* STMP — Personal Digital Stamp Collection
   Speicherung: lokal im Browser (IndexedDB).
   Kartenmaterial: OpenStreetMap über Leaflet.
*/

const DB_NAME = "stmp-collection";
const DB_VERSION = 1;
const STORE_NAME = "stamps";

let db;
let sourceImage = null;
let sourceFileName = "";
let zoom = 1;
let panX = 0;
let panY = 0;
let dragging = false;
let dragStart = null;

let shape = "perforated";
let paper = "#f0e5cf";
let blackWhite = false;
let showSerial = true;

let pendingCrops = [];
let currentDetailId = null;
let currentShareId = null;
let exportMode = "clean";
let map = null;
let mapMarkers = [];

const $ = id => document.getElementById(id);

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function databaseRequest(mode, action, value) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    const request = value === undefined
      ? store[action]()
      : store[action](value);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getAllStamps() {
  return (await databaseRequest("readonly", "getAll")) || [];
}

async function saveStamp(stamp) {
  await databaseRequest("readwrite", "put", stamp);
}

async function deleteStamp(id) {
  await databaseRequest("readwrite", "delete", id);
}

function showPage(name) {
  document.querySelectorAll(".page").forEach(page => {
    page.classList.remove("active");
  });

  document.querySelectorAll(".nav-button").forEach(button => {
    button.classList.toggle("active", button.dataset.page === name);
  });

  $("page-" + name).classList.add("active");

  if (name === "map") {
    setTimeout(() => {
      initializeMap();
      if (map) map.invalidateSize();
      refreshMap();
    }, 100);
  }

  if (name === "collection") {
    refreshCollection();
  }
}

function startCreating() {
  resetEditor();
  showPage("create");
}

function resetEditor() {
  sourceImage = null;
  sourceFileName = "";
  zoom = 1;
  panX = 0;
  panY = 0;
  shape = "perforated";
  paper = "#f0e5cf";
  blackWhite = false;
  showSerial = true;
  pendingCrops = [];

  $("photo-input").value = "";
  $("zoom-control").value = 1;
  $("zoom-value").textContent = "1.0×";
  $("bw-toggle").checked = false;
  $("serial-toggle").checked = true;

  document.querySelectorAll("[data-shape]").forEach(button => {
  button.classList.toggle("active", button.dataset.shape === "perforated");
});

document.querySelectorAll("[data-paper]").forEach(button => {
  button.classList.toggle("active", button.dataset.paper === paper);
});

  $("stamp-preview").style.display = "none";
  $("preview-placeholder").style.display = "flex";
  $("add-crop-button").disabled = true;
  $("to-details-button").disabled = true;
  $("pending-crops").textContent = "";

  showEditorStep(1);
  renderPreview();
}

function showEditorStep(step) {
  const imageStep = step === 1;

  $("editor-image-step").classList.toggle("hidden", !imageStep);
  $("editor-details-step").classList.toggle("hidden", imageStep);

  $("step-indicator-1").classList.toggle("active", imageStep);
  $("step-indicator-2").classList.toggle("active", !imageStep);

  if (!imageStep) {
    renderPreview();
    renderDetailsPreview();
  }
}

function loadImageFile(file) {
  if (!file) return;

  if (!file.type.startsWith("image/")) {
    alert("Bitte wähle eine Bilddatei aus.");
    return;
  }

  const url = URL.createObjectURL(file);
  const image = new Image();

  image.onload = () => {
    sourceImage = image;
    sourceFileName = file.name;
    zoom = 1;
    panX = 0;
    panY = 0;

    $("preview-placeholder").style.display = "none";
    $("stamp-preview").style.display = "block";
    $("add-crop-button").disabled = false;
    $("to-details-button").disabled = false;

    renderPreview();
    URL.revokeObjectURL(url);
  };

  image.onerror = () => {
    alert("Das Bild konnte nicht geladen werden.");
    URL.revokeObjectURL(url);
  };

  image.src = url;
}

function shapePath(ctx, x, y, width, height, type) {
  ctx.beginPath();

  if (type === "round") {
    ctx.ellipse(
      x + width / 2,
      y + height / 2,
      width / 2,
      height / 2,
      0, 0, Math.PI * 2
    );
  } else if (type === "square") {
    ctx.rect(x, y, width, height);
  } else if (type === "rounded") {
    const radius = Math.min(width, height) * 0.075;
    ctx.roundRect(x, y, width, height, radius);
  } else {
    const teeth = 13;
    const steps = teeth * 4;
    const radius = Math.min(width, height) * 0.018;

    const points = [];

    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      points.push([x + t * width, y]);
    }

    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      points.push([x + width, y + t * height]);
    }

    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      points.push([x + width - t * width, y + height]);
    }

    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      points.push([x, y + height - t * height]);
    }

    points.forEach((point, index) => {
      const next = points[(index + 1) % points.length];
      const dx = next[0] - point[0];
      const dy = next[1] - point[1];
      const length = Math.hypot(dx, dy) || 1;
      const nx = -dy / length;
      const ny = dx / length;

      const alternating = index % 2 === 0 ? 1 : -1;
      const offset = radius * alternating;

      const px = point[0] + nx * offset;
      const py = point[1] + ny * offset;

      if (index === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });

    ctx.closePath();
    return;
  }

  ctx.closePath();
}

function calculateCrop() {
  if (!sourceImage) return null;

  const outputWidth = 720;
  const outputHeight = 900;

  const sourceWidth = sourceImage.naturalWidth;
  const sourceHeight = sourceImage.naturalHeight;

  const baseScale = Math.max(
    outputWidth / sourceWidth,
    outputHeight / sourceHeight
  );

  const scale = baseScale * zoom;
  const visibleWidth = outputWidth / scale;
  const visibleHeight = outputHeight / scale;

  const maxX = Math.max(0, sourceWidth - visibleWidth);
  const maxY = Math.max(0, sourceHeight - visibleHeight);

  const centerX = sourceWidth / 2 - panX / scale;
  const centerY = sourceHeight / 2 - panY / scale;

  const sx = Math.max(0, Math.min(
    maxX,
    centerX - visibleWidth / 2
  ));

  const sy = Math.max(0, Math.min(
    maxY,
    centerY - visibleHeight / 2
  ));

  return {
    sx,
    sy,
    sw: visibleWidth,
    sh: visibleHeight,
    outputWidth,
    outputHeight
  };
}

function drawStamp(canvas, options = {}) {
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;

  ctx.clearRect(0, 0, width, height);

  const margin = Math.round(width * 0.055);
  const x = margin;
  const y = margin;
  const stampWidth = width - margin * 2;
  const stampHeight = height - margin * 2;

  const currentShape = options.shape || shape;
  const currentPaper = options.paper || paper;
  const currentBW = options.blackWhite ?? blackWhite;
  const currentSerial = options.showSerial ?? showSerial;

  // Papierform
  shapePath(ctx, x, y, stampWidth, stampHeight, currentShape);
  ctx.fillStyle = currentPaper;
  ctx.fill();

  ctx.save();
  shapePath(ctx, x, y, stampWidth, stampHeight, currentShape);
  ctx.clip();

  // Foto in die Briefmarke einpassen
  if (sourceImage) {
    const crop = options.crop || calculateCrop();

    if (crop) {
      ctx.save();

      if (currentBW) {
        ctx.filter = "grayscale(1)";
      }

      ctx.drawImage(
        sourceImage,
        crop.sx, crop.sy, crop.sw, crop.sh,
        x, y, stampWidth, stampHeight
      );

      ctx.restore();
    }
  }

  // Dezenter innerer Papierrand
  ctx.strokeStyle = currentPaper === "#292a28"
    ? "#ffffff55"
    : "#5c514033";
  ctx.lineWidth = Math.max(2, width * 0.003);

  shapePath(
    ctx,
    x + margin * 0.55,
    y + margin * 0.55,
    stampWidth - margin * 1.1,
    stampHeight - margin * 1.1,
    currentShape
  );
  ctx.stroke();

  // Kleine Seriennummer
  if (currentSerial) {
    ctx.font = `${Math.round(width * 0.025)}px DM Mono, monospace`;
    ctx.textAlign = "right";
    ctx.fillStyle = currentPaper === "#292a28"
      ? "#ffffffcc"
      : "#292a28cc";
    ctx.fillText("STMP / 001", width - margin * 1.15, height - margin * 1.15);
  }

  ctx.restore();
}

function renderPreview() {
  drawStamp($("stamp-preview"));
}

function renderDetailsPreview() {
  drawStamp($("details-preview"));
}

function updatePendingLabel() {
  if (!pendingCrops.length) {
    $("pending-crops").textContent = "";
    return;
  }

  $("pending-crops").innerHTML =
    `<strong>${pendingCrops.length}</strong> additional crop(s) ready to save.`;
}

function addCurrentCrop() {
  if (!sourceImage) return;

  pendingCrops.push({
    crop: { ...calculateCrop() },
    shape,
    paper,
    blackWhite,
    showSerial
  });

  updatePendingLabel();

  // Zoom und Position zurücksetzen, damit der nächste Ausschnitt
  // an einer anderen Stelle gewählt werden kann.
  zoom = 1;
  panX = 0;
  panY = 0;

  $("zoom-control").value = 1;
  $("zoom-value").textContent = "1.0×";

  renderPreview();
}

function createStampData(options) {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 900;

  drawStamp(canvas, options);

  return canvas.toDataURL("image/png");
}

async function goToDetails() {
  if (!sourceImage) return;

  const current = {
    crop: { ...calculateCrop() },
    shape,
    paper,
    blackWhite,
    showSerial
  };

  const allCrops = [...pendingCrops, current];

  // Vorschaubild für den ersten Eintrag vorbereiten
  drawStamp($("details-preview"), allCrops[0]);

  $("details-series-count").textContent =
    allCrops.length > 1
      ? `${allCrops.length} stamps will be created from this photograph.`
      : "One new stamp will be added to your collection.";

  $("stamp-date").value = new Date().toISOString().slice(0, 10);
  $("stamp-title").value = "";
  $("stamp-country").value = "";
  $("stamp-category").value = "";
  $("stamp-description").value = "";
  $("stamp-location").value = "";
  $("stamp-lat").value = "";
  $("stamp-lng").value = "";
  $("stamp-collection").value = "";
  $("stamp-visibility").value = "private";

  // Die Ausschnitte werden für den Speichervorgang zwischengespeichert.
  window.stmpPreparedCrops = allCrops;

  showEditorStep(2);
}

async function savePreparedStamps() {
  const title = $("stamp-title").value.trim();

  if (!title) {
    alert("Bitte gib deiner Briefmarke einen Titel.");
    $("stamp-title").focus();
    return;
  }

  const prepared = window.stmpPreparedCrops || [];
  if (!prepared.length) return;

  const button = $("save-stamp-button");
  button.disabled = true;
  button.textContent = "Saving…";

  try {
    const date = $("stamp-date").value;
    const country = $("stamp-country").value.trim().toUpperCase();
    const category = $("stamp-category").value.trim();
    const description = $("stamp-description").value.trim();
    const location = $("stamp-location").value.trim();
    const latitude = parseFloat($("stamp-lat").value);
    const longitude = parseFloat($("stamp-lng").value);
    const collection = $("stamp-collection").value.trim();
    const visibility = $("stamp-visibility").value;

    const validCoordinates =
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      latitude >= -90 && latitude <= 90 &&
      longitude >= -180 && longitude <= 180;

    const existing = await getAllStamps();
    const startNumber = existing.length + 1;

    for (let i = 0; i < prepared.length; i++) {
      const options = prepared[i];
      const imageData = createStampData(options);

      const stamp = {
        id: crypto.randomUUID(),
        title: prepared.length > 1
          ? `${title} ${String(i + 1).padStart(2, "0")}`
          : title,
        date,
        country,
        category,
        description,
        location,
        latitude: validCoordinates ? latitude : null,
        longitude: validCoordinates ? longitude : null,
        collection,
        visibility,
        favorite: false,
        serial: String(startNumber + i).padStart(4, "0"),
        image: imageData,
        shape: options.shape,
        paper: options.paper,
        blackWhite: options.blackWhite,
        createdAt: new Date().toISOString()
      };

      await saveStamp(stamp);
    }

    pendingCrops = [];
    window.stmpPreparedCrops = [];

    button.disabled = false;
    button.textContent = "Save to collection →";

    showPage("collection");
    alert(
      prepared.length === 1
        ? "Your stamp has been added to the collection."
        : `${prepared.length} stamps have been added to the collection.`
    );
  } catch (error) {
    console.error(error);
    alert("Speichern fehlgeschlagen. Bitte versuche es erneut.");
    button.disabled = false;
    button.textContent = "Save to collection →";
  }
}

async function refreshCollection() {
  const stamps = await getAllStamps();

  $("stamp-count").textContent = stamps.length;

  const search = $("collection-search").value.toLowerCase();
  const category = $("category-filter").value;
  const sort = $("sort-select").value;

  let filtered = stamps.filter(stamp => {
    const haystack = [
      stamp.title,
      stamp.location,
      stamp.country,
      stamp.category,
      stamp.collection,
      stamp.description
    ].join(" ").toLowerCase();

    return haystack.includes(search) &&
      (!category || stamp.category === category);
  });

  if (sort === "newest") {
    filtered.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  } else if (sort === "oldest") {
    filtered.sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
  } else if (sort === "name") {
    filtered.sort((a, b) => a.title.localeCompare(b.title));
  } else if (sort === "location") {
    filtered.sort((a, b) => (a.location || "").localeCompare(b.location || ""));
  }

  updateCategoryOptions(stamps);

  const grid = $("collection-grid");
  grid.innerHTML = "";

  filtered.forEach(stamp => {
    const card = document.createElement("article");
    card.className = "stamp-card";
    card.innerHTML = `
      <div class="stamp-card-image">
        <img src="${stamp.image}" alt="">
      </div>
      <div class="stamp-card-meta">
        <div>
          <div class="stamp-card-title">${escapeHTML(stamp.title)}</div>
          <div class="stamp-card-subtitle">
            ${escapeHTML(stamp.location || stamp.category || stamp.date || "STMP")}
          </div>
        </div>
        <span class="favorite-mark">${stamp.favorite ? "♥" : ""}</span>
      </div>
    `;

    card.addEventListener("click", () => openDetail(stamp.id));
    grid.appendChild(card);
  });

  $("empty-state").style.display =
    stamps.length === 0 ? "block" : "none";

  grid.style.display =
    filtered.length === 0 ? "none" : "grid";

  if (stamps.length > 0 && filtered.length === 0) {
    grid.style.display = "none";
  }
}

function updateCategoryOptions(stamps) {
  const select = $("category-filter");
  const current = select.value;

  const categories = [...new Set(
    stamps.map(stamp => stamp.category).filter(Boolean)
  )].sort();

  select.innerHTML = '<option value="">All categories</option>';

  categories.forEach(category => {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category;
    select.appendChild(option);
  });

  select.value = current;
}

function escapeHTML(value) {
  return String(value || "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

async function openDetail(id) {
  const stamps = await getAllStamps();
  const stamp = stamps.find(item => item.id === id);
  if (!stamp) return;

  currentDetailId = id;

  $("detail-content").innerHTML = `
    <div class="detail-layout-inner">
      <div class="detail-image-wrap">
        <img src="${stamp.image}" alt="${escapeHTML(stamp.title)}">
      </div>

      <div class="detail-info">
        <div class="eyebrow">STAMP NO. ${escapeHTML(stamp.serial)}</div>
        <h2>${escapeHTML(stamp.title)}</h2>
        <p>${escapeHTML(stamp.description || "A moment in your collection.")}</p>

        <div class="detail-data">
          ${detailRow("Date", stamp.date)}
          ${detailRow("Location", stamp.location)}
          ${detailRow("Country", stamp.country)}
          ${detailRow("Category", stamp.category)}
          ${detailRow("Collection", stamp.collection)}
          ${detailRow("Serial", stamp.serial)}
          ${detailRow("Visibility", stamp.visibility)}
        </div>

        <div class="detail-buttons">
          <button class="secondary-button" onclick="toggleFavorite('${stamp.id}')">
            ${stamp.favorite ? "♥ Remove favourite" : "♡ Add favourite"}
          </button>
          <button class="secondary-button" onclick="openShare('${stamp.id}')">
            Share stamp ↗
          </button>
          <button class="secondary-button" onclick="downloadClean('${stamp.id}')">
            Clean PNG ↓
          </button>
          <button class="secondary-button" onclick="deleteCurrentStamp()">
            Delete
          </button>
        </div>
      </div>
    </div>
  `;

  $("detail-modal").classList.remove("hidden");
}

function detailRow(label, value) {
  if (!value) return "";
  return `
    <div>
      <span>${escapeHTML(label)}</span>
      <span>${escapeHTML(value)}</span>
    </div>
  `;
}

function closeDetail() {
  $("detail-modal").classList.add("hidden");
  currentDetailId = null;
}

async function toggleFavorite(id) {
  const stamps = await getAllStamps();
  const stamp = stamps.find(item => item.id === id);
  if (!stamp) return;

  stamp.favorite = !stamp.favorite;
  await saveStamp(stamp);

  await openDetail(id);
  refreshCollection();
}

async function deleteCurrentStamp() {
  if (!currentDetailId) return;

  if (!confirm("Delete this stamp from your collection?")) return;

  await deleteStamp(currentDetailId);
  closeDetail();
  refreshCollection();
  refreshMap();
}

function downloadDataURL(dataURL, filename) {
  const link = document.createElement("a");
  link.href = dataURL;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function downloadClean(id) {
  const stamps = await getAllStamps();
  const stamp = stamps.find(item => item.id === id);
  if (!stamp) return;

  downloadDataURL(stamp.image, `stmp-${stamp.serial}-clean.png`);
}

async function openShare(id) {
  const stamps = await getAllStamps();
  const stamp = stamps.find(item => item.id === id);
  if (!stamp) return;

  currentShareId = id;
  exportMode = "clean";

  document.querySelectorAll("[data-export]").forEach(button => {
    button.classList.toggle(button.dataset.export === exportMode, "active");
  });

  $("share-modal").classList.remove("hidden");
  drawSharePreview(stamp);
}

function closeShare() {
  $("share-modal").classList.add("hidden");
  currentShareId = null;
}

function drawSharePreview(stamp) {
  const canvas = $("share-preview");
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (exportMode === "clean") {
    const image = new Image();

    image.onload = () => {
      const maxWidth = 790;
      const maxHeight = 1030;
      const ratio = Math.min(
        maxWidth / image.width,
        maxHeight / image.height
      );

      const width = image.width * ratio;
      const height = image.height * ratio;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(
        image,
        (canvas.width - width) / 2,
        (canvas.height - height) / 2,
        width,
        height
      );
    };

    image.src = stamp.image;
    return;
  }

  // SHARE EDITION
  ctx.fillStyle = "#f5f2eb";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "#9b7654";
  ctx.font = "20px monospace";
  ctx.textAlign = "center";
  ctx.fillText("STMP.  /  PERSONAL STAMP COLLECTION", 540, 95);

  ctx.fillStyle = "#252722";
  ctx.font = "italic 62px Georgia";
  ctx.fillText("A moment collected.", 540, 190);

  const image = new Image();

  image.onload = () => {
    const maxWidth = 690;
    const maxHeight = 810;
    const ratio = Math.min(
      maxWidth / image.width,
      maxHeight / image.height
    );

    const width = image.width * ratio;
    const height = image.height * ratio;

    ctx.save();
    ctx.shadowColor = "#00000020";
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 14;

    ctx.drawImage(
      image,
      (canvas.width - width) / 2,
      270 + (maxHeight - height) / 2,
      width,
      height
    );
    ctx.restore();

    ctx.fillStyle = "#252722";
    ctx.textAlign = "center";
    ctx.font = "50px Georgia";
    ctx.fillText(stamp.title, 540, 1160);

    const details = [stamp.location, stamp.date]
      .filter(Boolean)
      .join("  ·  ");

    ctx.fillStyle = "#89877f";
    ctx.font = "21px monospace";
    ctx.fillText(details, 540, 1205);

    ctx.fillStyle = "#9b7654";
    ctx.font = "17px monospace";
    ctx.fillText("COLLECTED WITH STMP", 540, 1290);
  };

  image.src = stamp.image;
}

async function refreshSharePreview() {
  if (!currentShareId) return;

  const stamps = await getAllStamps();
  const stamp = stamps.find(item => item.id === currentShareId);

  if (stamp) drawSharePreview(stamp);
}

async function downloadShareImage() {
  if (!currentShareId) return;

  const stamps = await getAllStamps();
  const stamp = stamps.find(item => item.id === currentShareId);
  if (!stamp) return;

  const canvas = $("share-preview");
  const filename = exportMode === "clean"
    ? `stmp-${stamp.serial}-clean.png`
    : `stmp-${stamp.serial}-share-edition.png`;

  downloadDataURL(canvas.toDataURL("image/png"), filename);
}

async function nativeShare() {
  if (!currentShareId) return;

  const canvas = $("share-preview");
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));

  if (!blob) return;

  const file = new File([blob], "stmp-share.png", {
    type: "image/png"
  });

  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        title: "My STMP",
        text: "A moment collected.",
        files: [file]
      });
    } catch (error) {
      if (error.name !== "AbortError") {
        console.error(error);
      }
    }
  } else {
    downloadShareImage();
    alert("Dein Gerät unterstützt das direkte Teilen hier nicht. Das Bild wurde heruntergeladen.");
  }
}

function initializeMap() {
  if (map || !window.L) return;

  map = L.map("world-map", {
    scrollWheelZoom: false
  }).setView([25, 10], 2);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 18
  }).addTo(map);
}

async function refreshMap() {
  if (!map) return;

  mapMarkers.forEach(marker => map.removeLayer(marker));
  mapMarkers = [];

  const stamps = await getAllStamps();
  const located = stamps.filter(stamp =>
    Number.isFinite(stamp.latitude) &&
    Number.isFinite(stamp.longitude)
  );

  $("map-stamp-count").textContent = located.length;

  const places = new Set(
    located.map(stamp => stamp.location || `${stamp.latitude},${stamp.longitude}`)
  );

  $("map-place-count").textContent = `${places.size} PLACES`;
  $("map-empty").style.display = located.length ? "none" : "block";

  located.forEach(stamp => {
    const markerIcon = L.divIcon({
      className: "",
      html: '<div class="stmp-map-marker"></div>',
      iconSize: [18, 18],
      iconAnchor: [9, 9]
    });

    const marker = L.marker(
      [stamp.latitude, stamp.longitude],
      { icon: markerIcon }
    ).addTo(map);

    const popup = document.createElement("div");
    popup.style.width = "150px";

    const image = document.createElement("img");
    image.src = stamp.image;
    image.alt = stamp.title;
    image.style.width = "100%";
    image.style.display = "block";
    image.style.marginBottom = "7px";

    const title = document.createElement("strong");
    title.textContent = stamp.title;

    const location = document.createElement("div");
    location.textContent = stamp.location || "";
    location.style.fontSize = "11px";

    const openButton = document.createElement("button");
    openButton.textContent = "Open stamp";
    openButton.style.marginTop = "8px";
    openButton.addEventListener("click", () => openDetail(stamp.id));

    popup.append(image, title, location, openButton);
    marker.bindPopup(popup);

    mapMarkers.push(marker);
  });

  if (located.length === 1) {
    map.setView([located[0].latitude, located[0].longitude], 5);
  } else if (located.length > 1) {
    const bounds = L.latLngBounds(
      located.map(stamp => [stamp.latitude, stamp.longitude])
    );
    map.fitBounds(bounds, { padding: [35, 35], maxZoom: 5 });
  }
}

function getCurrentLocation() {
  if (!navigator.geolocation) {
    alert("Standortbestimmung wird von diesem Gerät nicht unterstützt.");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    position => {
      $("stamp-lat").value = position.coords.latitude.toFixed(6);
      $("stamp-lng").value = position.coords.longitude.toFixed(6);
    },
    error => {
      alert("Standort konnte nicht ermittelt werden. Bitte prüfe die Berechtigung.");
    },
    {
      enableHighAccuracy: true,
      timeout: 12000
    }
  );
}

/* ---------------------------------
   EDITOR INTERACTIONS
---------------------------------- */

$("photo-input").addEventListener("change", event => {
  loadImageFile(event.target.files[0]);
});

$("zoom-control").addEventListener("input", event => {
  zoom = Number(event.target.value);
  $("zoom-value").textContent = `${zoom.toFixed(1)}×`;
  renderPreview();
});

$("shape-choices").addEventListener("click", event => {
  const button = event.target.closest("[data-shape]");
  if (!button) return;

  shape = button.dataset.shape;

  document.querySelectorAll("[data-shape]").forEach(item => {
    item.classList.toggle("active", item === button);
  });

  const labels = {
    perforated: "CLASSIC PERFORATION",
    round: "ROUND",
    square: "SQUARE",
    rounded: "SOFT CORNERS"
  };

  $("preview-shape-label").textContent = labels[shape];
  renderPreview();
});

$("paper-choices").addEventListener("click", event => {
  const button = event.target.closest("[data-paper]");
  if (!button) return;

  paper = button.dataset.paper;

  document.querySelectorAll("[data-paper]").forEach(item => {
    item.classList.toggle("active", item === button);
  });

  renderPreview();
});

$("bw-toggle").addEventListener("change", event => {
  blackWhite = event.target.checked;
  renderPreview();
});

$("serial-toggle").addEventListener("change", event => {
  showSerial = event.target.checked;
  renderPreview();
});

$("add-crop-button").addEventListener("click", addCurrentCrop);
$("to-details-button").addEventListener("click", goToDetails);
$("back-to-image-button").addEventListener("click", () => showEditorStep(1));
$("save-stamp-button").addEventListener("click", savePreparedStamps);
$("location-button").addEventListener("click", getCurrentLocation);

$("stamp-preview").addEventListener("pointerdown", event => {
  if (!sourceImage) return;

  dragging = true;
  dragStart = {
    x: event.clientX,
    y: event.clientY,
    panX,
    panY
  };

  $("stamp-preview").setPointerCapture(event.pointerId);
});

$("stamp-preview").addEventListener("pointermove", event => {
  if (!dragging || !dragStart) return;

  const rect = $("stamp-preview").getBoundingClientRect();
  const scale = 720 / rect.width;

  panX = dragStart.panX + (event.clientX - dragStart.x) * scale;
  panY = dragStart.panY + (event.clientY - dragStart.y) * scale;

  renderPreview();
});

$("stamp-preview").addEventListener("pointerup", () => {
  dragging = false;
  dragStart = null;
});

$("stamp-preview").addEventListener("pointercancel", () => {
  dragging = false;
  dragStart = null;
});

/* ---------------------------------
   COLLECTION INTERACTIONS
---------------------------------- */

$("collection-search").addEventListener("input", refreshCollection);
$("sort-select").addEventListener("change", refreshCollection);
$("category-filter").addEventListener("change", refreshCollection);

document.querySelectorAll(".nav-button").forEach(button => {
  button.addEventListener("click", () => showPage(button.dataset.page));
});

/* ---------------------------------
   SHARE INTERACTIONS
---------------------------------- */

document.querySelectorAll("[data-export]").forEach(button => {
  button.addEventListener("click", () => {
    exportMode = button.dataset.export;

    document.querySelectorAll("[data-export]").forEach(item => {
      item.classList.toggle("active", item === button);
    });

    refreshSharePreview();
  });
});

$("download-share-button").addEventListener("click", downloadShareImage);
$("native-share-button").addEventListener("click", nativeShare);

/* ---------------------------------
   STARTUP
---------------------------------- */

async function startApp() {
  try {
    db = await openDatabase();
    await refreshCollection();
  } catch (error) {
    console.error(error);
    alert("STMP konnte den lokalen Speicher nicht öffnen.");
  }
}

startApp();