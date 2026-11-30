const MODE_CONFIG = {
  quiet: { label: "Quiet", target: [5, 2.8] },
  study: { label: "Study", target: [5.5, 4], contextOnly: true },
  happy: { label: "Happy", target: [7.2, 5.8] },
  dance: { label: "Dance", target: [7.2, 8] },
  "sad-mellow": { label: "Sad / Mellow", target: [3, 3.2] },
  energetic: { label: "Energetic", target: [5.2, 8] },
};

const QUEUE_SIZE = 8;
const MAX_MOOD_DISTANCE = 2.8;
const RANK_NOISE = 0.12;
const tracksElement = document.querySelector("#track-list");
const statusElement = document.querySelector("#queue-status");
const shuffleButton = document.querySelector("#shuffle-button");
const moodButtons = [...document.querySelectorAll(".mood-button")];
const playerTitle = document.querySelector("#player-title");
const playerHint = document.querySelector("#player-hint");
const playerSlot = document.querySelector("#player-slot");
const playerAttribution = document.querySelector("#player-attribution");

let catalog = [];
let currentMode = null;
let currentQueue = [];
let selectedTrackId = null;

function safeHttpsUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;

  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function validTrack(track) {
  if (!track || typeof track !== "object") return false;
  if (typeof track.id !== "string" || !track.id.trim()) return false;
  if (typeof track.title !== "string" || !track.title.trim()) return false;
  if (typeof track.artist !== "string" || !track.artist.trim()) return false;
  if (!["audio", "embed", "link"].includes(track.playbackType)) return false;
  if (!safeHttpsUrl(track.playbackUrl) || !safeHttpsUrl(track.sourceUrl)) return false;

  const hasCoordinates =
    Number.isFinite(Number(track.valence)) &&
    Number.isFinite(Number(track.arousal)) &&
    Number(track.valence) >= 1 &&
    Number(track.valence) <= 9 &&
    Number(track.arousal) >= 1 &&
    Number(track.arousal) <= 9;
  const hasStudyContext =
    Array.isArray(track.contexts) &&
    track.contexts.some((context) => String(context).toLowerCase() === "study");

  return hasCoordinates || hasStudyContext;
}

function moodDistance(track, target) {
  const valenceDelta = Number(track.valence) - target[0];
  const arousalDelta = Number(track.arousal) - target[1];
  return Math.hypot(valenceDelta, arousalDelta);
}

function candidatesForMode(mode) {
  const config = MODE_CONFIG[mode];
  if (!config) return [];

  return catalog
    .filter((track) => {
      if (config.contextOnly) {
        return (
          Array.isArray(track.contexts) &&
          track.contexts.some((context) => String(context).toLowerCase() === "study")
        );
      }
      return Number.isFinite(Number(track.valence)) && Number.isFinite(Number(track.arousal));
    })
    .map((track) => ({
      track,
      distance: config.contextOnly ? 0 : moodDistance(track, config.target),
      tieBreaker: Math.random() * RANK_NOISE,
    }))
    .filter((candidate) => config.contextOnly || candidate.distance <= MAX_MOOD_DISTANCE)
    .sort((left, right) => {
      return left.distance + left.tieBreaker - (right.distance + right.tieBreaker);
    });
}

function makeQueue(mode) {
  return candidatesForMode(mode)
    .slice(0, QUEUE_SIZE)
    .map((candidate) => candidate.track);
}

function addText(parent, tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  element.textContent = text;
  parent.append(element);
  return element;
}

function addLink(parent, label, url) {
  const safeUrl = safeHttpsUrl(url);
  if (!safeUrl) return;

  const link = document.createElement("a");
  link.href = safeUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = label;
  parent.append(link);
}

function renderAttribution(track) {
  playerAttribution.replaceChildren();

  const attribution = typeof track.attribution === "string" ? track.attribution.trim() : "";
  if (attribution) {
    playerAttribution.append(document.createTextNode(`${attribution} · `));
  }

  addLink(playerAttribution, track.provider || "Track source", track.sourceUrl);
  const licenseUrl = safeHttpsUrl(track.licenseUrl);
  if (licenseUrl) {
    if (playerAttribution.childNodes.length > 0) {
      playerAttribution.append(document.createTextNode(" · "));
    }
    addLink(playerAttribution, track.licenseName || "License", licenseUrl);
  }
}

function renderPlayer(track) {
  selectedTrackId = track.id;
  playerTitle.textContent = track.title;
  playerHint.textContent = track.artist;
  playerSlot.replaceChildren();

  const playbackUrl = safeHttpsUrl(track.playbackUrl);
  if (!playbackUrl) {
    playerHint.textContent = "This track has no valid secure playback URL.";
    return;
  }

  if (track.playbackType === "audio") {
    const audio = document.createElement("audio");
    audio.className = "player-audio";
    audio.controls = true;
    audio.preload = "none";
    audio.src = playbackUrl;
    audio.setAttribute("aria-label", `Play ${track.title} by ${track.artist}`);
    playerSlot.append(audio);
  } else if (track.playbackType === "embed") {
    const frame = document.createElement("iframe");
    frame.className = "player-frame";
    frame.src = playbackUrl;
    frame.title = `${track.title} by ${track.artist}`;
    frame.loading = "lazy";
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.allow = "encrypted-media; fullscreen";
    frame.allowFullscreen = true;
    playerSlot.append(frame);
  } else {
    const card = document.createElement("div");
    card.className = "player-link-card";
    const content = document.createElement("div");
    addText(content, "p", "track-artist", "Open the original track page to listen.");
    addLink(content, "Open track page", playbackUrl);
    content.lastElementChild.className = "source-button";
    card.append(content);
    playerSlot.append(card);
  }

  renderAttribution(track);
  renderQueue();
}

function renderQueue() {
  tracksElement.replaceChildren();
  const label = MODE_CONFIG[currentMode]?.label || "mood";
  const matchingCount = currentMode ? candidatesForMode(currentMode).length : 0;

  if (currentQueue.length === 0) {
    statusElement.textContent = matchingCount === 0
      ? currentMode === "study"
        ? "No tracks are marked as Study context yet. Add contexts: [\"Study\"] to suitable tracks in data/tracks.json."
        : "No tracks are close enough to this mood yet. Add more scored tracks to data/tracks.json."
      : `No tracks matched ${label} this time. Try Shuffle again.`;
    shuffleButton.disabled = matchingCount === 0;
    return;
  }

  statusElement.textContent = `${currentQueue.length} tracks for ${label}. The order changes when you shuffle.`;
  shuffleButton.disabled = false;

  currentQueue.forEach((track, index) => {
    const item = document.createElement("li");
    item.className = "track-row";
    if (track.id === selectedTrackId) item.classList.add("is-playing");

    const copy = document.createElement("div");
    copy.className = "track-copy";
    addText(copy, "p", "track-title", `${String(index + 1).padStart(2, "0")}  ${track.title}`);
    addText(copy, "p", "track-artist", track.artist);

    const links = document.createElement("div");
    links.className = "track-links";
    addLink(links, track.provider || "Source", track.sourceUrl);
    if (track.licenseUrl) {
      addLink(links, track.licenseName || "License", track.licenseUrl);
    }
    copy.append(links);

    const actions = document.createElement("div");
    actions.className = "track-actions";
    const playButton = document.createElement("button");
    playButton.className = "play-button";
    playButton.type = "button";
    playButton.textContent = track.playbackType === "link" ? "Open" : "Play";
    playButton.setAttribute("aria-label", `${track.playbackType === "link" ? "Open" : "Play"} ${track.title} by ${track.artist}`);
    playButton.addEventListener("click", () => renderPlayer(track));
    actions.append(playButton);

    item.append(copy, actions);
    tracksElement.append(item);
  });
}

function selectMode(mode) {
  if (!MODE_CONFIG[mode]) return;

  currentMode = mode;
  currentQueue = makeQueue(mode);
  moodButtons.forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  });
  renderQueue();
}

async function loadCatalog() {
  try {
    const response = await fetch("./data/tracks.json", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Catalog request failed with HTTP ${response.status}.`);
    }

    const data = await response.json();
    if (!data || !Array.isArray(data.tracks)) {
      throw new Error('Catalog format must be an object with a "tracks" array.');
    }

    catalog = data.tracks.filter(validTrack);
    if (catalog.length !== data.tracks.length) {
      console.warn(`Ignored ${data.tracks.length - catalog.length} invalid or incomplete track record(s).`);
    }

    if (catalog.length === 0) {
      statusElement.textContent = "The catalog is empty. Add your first cleared track in data/tracks.json.";
      return;
    }

    selectMode("quiet");
  } catch (error) {
    console.error("Could not load the track catalog:", error);
    statusElement.textContent = `Could not load the track catalog: ${error.message}`;
  }
}

moodButtons.forEach((button) => {
  button.addEventListener("click", () => selectMode(button.dataset.mode));
});

shuffleButton.addEventListener("click", () => {
  if (currentMode) selectMode(currentMode);
});

loadCatalog();
