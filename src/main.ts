import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";

interface DeviceState {
  robot: string;
  owner: string;
  mood?: string;
  volume?: number;
  muted?: boolean;
  ssid?: string;
  rssi?: number;
  fw?: string;
  fw_label: string;
  chip?: string;
  model?: string;
  id?: string;
  skin?: string;
  ip: string;
  connected: boolean;
  problem?: string;
  // Firmware too old to check the Pal's identity before the token is sent.
  legacy_pairing?: boolean;
  // CubiCare; absent on firmware without it.
  care?: CareState | null;
  // Saved settings profiles; absent on firmware without them.
  profile?: ProfilesState | null;
  // Other Pals and friends; absent on firmware without PalLink.
  pals?: PalsState | null;
}

interface NearbyPal {
  id: string;
  bucket: string;
  rssi: number;
  friend: boolean;
  name: string;
}

interface PalFriend {
  id: string;
  name: string;
  // The name with the short id added when two friends share a name; absent
  // on firmware that doesn't send it.
  label?: string;
  near: string;
  care: boolean;
  focus: boolean;
}

interface PalsState {
  on: boolean;
  running: boolean;
  greet: boolean;
  focus: boolean;
  channel: number;
  quietFor: string;
  // This Pal's short id, as other Pals list it ("Pal 3f9a").
  me?: string;
  code: string;
  codeSec?: number;
  // "expired" or "tries" shortly after a code stopped working.
  codeLost?: string;
  nearby: NearbyPal[];
  friends: PalFriend[];
  outbox: { to: string; status: string } | null;
}

interface ProfileSlot {
  slot: number;
  name: string;
  empty: boolean;
}

interface ProfilesState {
  active: number;
  def: number;
  modified: boolean;
  slots: ProfileSlot[];
}

interface CareState {
  on: boolean;
  gesture: boolean;
  paused: string;
  food: number;
  fun: number;
  energy: number;
  love: number;
  need: string;
  grumpy: boolean;
}

interface DiscoveredPal {
  id: string;
  name: string;
  ip: string;
  port: number;
  model: string;
  chip?: string;
  fw: string;
}

interface PairResponse {
  ok: boolean;
  token?: string;
  robot?: string;
  owner?: string;
  fw?: string;
  msg?: string;
}

interface ConnectedAccounts {
  google_connected: boolean;
  microsoft_connected: boolean;
  microsoft_available: boolean;
  ics_url: string | null;
}

interface CalendarSyncSettings {
  private_mode: boolean;
  skip_all_day: boolean;
  skip_tentative: boolean;
}

interface CalendarSyncConfig {
  private_mode: boolean;
  skip_all_day: boolean;
  skip_tentative: boolean;
  leadTimeMin: number;
}

interface CalendarEvent {
  id: string;
  title: string;
  start: number; // Unix epoch seconds
  end: number;
  source: string;
  is_all_day: boolean;
  is_tentative: boolean;
}

interface FirmwareUpdateInfo {
  available: boolean;
  latest_version: string | null;
  current_version: string;
  chip: string | null;
  blocked_reason: string | null;
  notes_url: string | null;
  recover_url: string | null;
}

interface DesktopUpdateInfo {
  version: string;
  current_version: string;
  body?: string;
}

interface GeneralSettings {
  autostart: boolean;
  auto_update: boolean;
  app_version: string;
}

interface OtaProgress {
  stage: string;
  percent: number;
  message: string;
}

let currentDeviceIp: string | null = null;
// The skin the Pal last reported, to roll the dropdown back if a change fails.
let lastConfirmedSkin: string | null = null;
// When a skin change last failed; the error clears on a later good poll.
let skinErrorAt = 0;
const SKIN_ERROR_MIN_MS = 10_000;
// The CubiCare toggle's last value confirmed by the Pal, and whether a
// change is on its way (the 5 s refresh must not flip it back meanwhile).
let lastConfirmedCare: boolean | null = null;
let careBusy = false;
let firmwareUpdateReady = false;
// True from "Install Update" until the update ends (or fails).
let otaInProgress = false;
let otaNotesUrl: string | null = null;
let otaRecoverUrl: string | null = null;
// Only re-check for firmware when the Pal's version changes, or hourly (the
// backend also caches cubipal.com/firmware/latest.json for an hour).
const FIRMWARE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
let lastFirmwareCheckAt = 0;
let lastFirmwareCheckVersion: string | undefined;

document.addEventListener("DOMContentLoaded", async () => {
  reportClockFormat();
  setupSnoozeBanner();
  setupTabs();
  setupPairingModal();
  setupFocusModal();
  setupActionButtons();
  setupCareCard();
  setupProfilesCard();
  setupPalsCard();
  setupCalendarTab();
  setupRemindersTab();
  setupTrayListeners();
  setupOta();
  setupGeneralTab();

  // Load initial paired device status and calendars
  await refreshDeviceStatus();
  await refreshConnectedAccounts();
  await loadCalendarSyncConfig();
  // Preview only: the Rust sync engine pushes to the Pal at startup and
  // every 5 minutes, and sends "calendar-events-updated" (KAN-33).
  await syncAndPreviewEvents(false);

  // Poll state every 15 seconds
  setInterval(refreshDeviceStatus, 15000);
});

// --------------------------------------------------------------------------
// Snooze (TR2-09): the tray's snooze shown in the window, with Resume
// --------------------------------------------------------------------------

/** Tells the backend whether this locale uses a 12-hour clock (tray text). */
function reportClockFormat() {
  const onePm = new Date(2020, 0, 1, 13, 0).toLocaleTimeString(undefined, { hour: "numeric" });
  invoke("set_clock_format", { twelveHour: !onePm.includes("13") }).catch(() => {});
}

function showSnooze(until: number | null) {
  const banner = document.getElementById("snooze-banner");
  const text = document.getElementById("snooze-text");
  if (!banner || !text) return;
  if (until && until * 1000 > Date.now()) {
    const time = new Date(until * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    text.textContent = `Alerts snoozed until ${time}`;
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
  }
}

async function setupSnoozeBanner() {
  document.getElementById("btn-resume-alerts")?.addEventListener("click", async () => {
    try {
      await invoke("resume_alerts");
    } catch (err) {
      alert(`Couldn't resume alerts: ${err}`);
    }
  });
  await listen<number | null>("snooze-changed", (event) => showSnooze(event.payload));
  try {
    showSnooze(await invoke<number | null>("get_snooze_state"));
  } catch {
    showSnooze(null);
  }
}

function setupTabs() {
  const navItems = document.querySelectorAll<HTMLButtonElement>(".nav-item");
  const tabPanes = document.querySelectorAll<HTMLElement>(".tab-pane");

  navItems.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const targetTab = btn.getAttribute("data-tab");
      if (!targetTab) return;

      navItems.forEach((item) => item.classList.remove("active"));
      tabPanes.forEach((pane) => pane.classList.remove("active"));

      btn.classList.add("active");
      const activePane = document.getElementById(`tab-${targetTab}`);
      if (activePane) {
        activePane.classList.add("active");
      }

      if (targetTab === "calendars") {
        await refreshConnectedAccounts();
        await syncAndPreviewEvents(false);
      }
    });
  });
}

async function refreshDeviceStatus() {
  try {
    const dev = await invoke<DeviceState | null>("get_paired_device");

    const nameEl = document.getElementById("device-name")!;
    const subtitleEl = document.getElementById("device-subtitle")!;
    const ipEl = document.getElementById("spec-ip")!;
    const wifiEl = document.getElementById("spec-wifi")!;
    const fwEl = document.getElementById("spec-fw")!;
    const volumeEl = document.getElementById("spec-volume")!;
    const skinEl = document.getElementById("spec-skin") as HTMLSelectElement | null;
    const pill = document.getElementById("sidebar-status-pill")!;
    const pillText = document.getElementById("sidebar-status-text")!;
    const btnOpenWeb = document.getElementById("btn-open-web") as HTMLButtonElement;
    const btnUnpair = document.getElementById("btn-unpair") as HTMLButtonElement;
    const btnTestChime = document.getElementById("btn-test-chime") as HTMLButtonElement;
    const noticeEl = document.getElementById("device-notice");
    noticeEl?.classList.toggle("hidden", !(dev && dev.connected && dev.legacy_pairing));

    if (dev && dev.connected) {
      currentDeviceIp = dev.ip;
      nameEl.textContent = dev.owner ? `${dev.robot} (${dev.owner}'s Pal)` : dev.robot;
      subtitleEl.textContent = "Paired and connected over local Wi-Fi";
      ipEl.textContent = `http://${dev.ip}`;
      wifiEl.textContent = dev.ssid ? `${dev.ssid} (${dev.rssi || 0} dBm)` : "Connected";
      fwEl.textContent = dev.fw_label;
      volumeEl.textContent = dev.muted ? "Muted" : `Level ${dev.volume ?? 3}`;
      if (skinEl) {
        skinEl.disabled = false;
        if (dev.skin) lastConfirmedSkin = dev.skin;
        if (document.activeElement !== skinEl && dev.skin) {
          skinEl.value = dev.skin;
        }
      }
      // The Pal answers again: an old skin error no longer applies (shown
      // for at least a few seconds so it can be read).
      const skinError = document.getElementById("skin-error");
      if (skinError && !skinError.classList.contains("hidden") && Date.now() - skinErrorAt > SKIN_ERROR_MIN_MS) {
        skinError.classList.add("hidden");
      }

      renderCare(dev.care ?? null);
      renderProfiles(dev.profile ?? null);
      renderPals(dev.pals ?? null);

      pill.className = "status-pill online";
      pillText.textContent = "Online";

      btnOpenWeb.disabled = false;
      btnUnpair.disabled = false;
      if (btnTestChime) btnTestChime.disabled = false;
      if (
        dev.fw !== lastFirmwareCheckVersion ||
        Date.now() - lastFirmwareCheckAt > FIRMWARE_CHECK_INTERVAL_MS
      ) {
        lastFirmwareCheckAt = Date.now();
        lastFirmwareCheckVersion = dev.fw;
        await checkFirmwareUpdate();
      }
    } else if (dev && !dev.connected) {
      document.getElementById("ota-card")?.classList.add("hidden");
      lastFirmwareCheckAt = 0; // re-check as soon as the Pal is back
      currentDeviceIp = dev.ip;
      nameEl.textContent = `${dev.robot} (Offline)`;
      subtitleEl.textContent = dev.problem || "Cannot reach device on the network";
      ipEl.textContent = dev.ip ? `http://${dev.ip} (Unreachable)` : "Unreachable";
      wifiEl.textContent = "Offline";
      fwEl.textContent = "—";
      volumeEl.textContent = "—";
      if (skinEl) {
        skinEl.disabled = true;
        skinEl.value = ""; // "—": the skin is unknown while offline
      }

      renderCare(null);
      renderProfiles(null);
      renderPals(null);

      pill.className = "status-pill offline";
      pillText.textContent = "Offline";

      btnOpenWeb.disabled = true;
      btnUnpair.disabled = false;
      if (btnTestChime) btnTestChime.disabled = true;
    } else {
      document.getElementById("ota-card")?.classList.add("hidden");
      lastFirmwareCheckAt = 0; // re-check as soon as the Pal is back
      currentDeviceIp = null;
      renderCare(null);
      renderProfiles(null);
      renderPals(null);
      nameEl.textContent = "No CubiPal Paired";
      subtitleEl.textContent = "Click Scan Network to find your Pal on this Wi-Fi, then use the show-code gesture to get its pairing code.";
      ipEl.textContent = "Not connected";
      wifiEl.textContent = "—";
      fwEl.textContent = "—";
      volumeEl.textContent = "—";
      if (skinEl) {
        skinEl.disabled = true;
        skinEl.value = "";
      }
      lastConfirmedSkin = null;
      document.getElementById("skin-error")?.classList.add("hidden");

      pill.className = "status-pill offline";
      pillText.textContent = "Disconnected";

      btnOpenWeb.disabled = true;
      btnUnpair.disabled = true;
      if (btnTestChime) btnTestChime.disabled = true;
    }
  } catch (err) {
    console.error("Failed to query paired device:", err);
  }
}

function setupActionButtons() {
  const btnScan = document.getElementById("btn-scan")!;
  const scanCard = document.getElementById("scan-results-card")!;
  const scanList = document.getElementById("scan-list")!;
  const scanTitle = document.getElementById("scan-title")!;

  btnScan.addEventListener("click", async () => {
    scanCard.classList.remove("hidden");
    scanTitle.textContent = "Scanning local Wi-Fi for CubiPals...";
    scanList.innerHTML = `<p class="text-muted text-sm py-2">Listening for mDNS advertisements (_cubipal._tcp)...</p>`;

    try {
      const pals = await invoke<DiscoveredPal[]>("scan_for_pals");
      if (pals.length === 0) {
        scanTitle.textContent = "No CubiPals Found";
        scanList.innerHTML = `
          <div class="text-muted text-sm py-2">
            No devices replied to mDNS discovery. Make sure your Pal is plugged in and on the same Wi-Fi.
          </div>
        `;
      } else {
        scanTitle.textContent = `Discovered CubiPals (${pals.length})`;
        scanList.innerHTML = "";
        // mDNS names and TXT values come from any device on the LAN: only ever
        // insert them as text, never as HTML.
        pals.forEach((pal) => {
          const row = document.createElement("div");
          row.className = "discovered-row";

          const info = document.createElement("div");
          info.className = "discovered-info";
          const nameEl = document.createElement("strong");
          nameEl.textContent = pal.name;
          const meta = document.createElement("div");
          meta.className = "discovered-meta";
          meta.textContent = `${pal.ip} \u2022 Model ${pal.model} \u2022 Firmware ${pal.fw}`;
          info.append(nameEl, meta);

          const btn = document.createElement("button");
          btn.className = "btn btn-primary btn-pair-pal";
          btn.textContent = "Pair";
          btn.setAttribute("aria-label", `Pair with ${pal.name}`);
          btn.addEventListener("click", () => openPairingModal(pal.ip, pal.name, pal.id));

          row.append(info, btn);
          scanList.appendChild(row);
        });
      }
    } catch (e) {
      scanTitle.textContent = "Scan Error";
      const msg = document.createElement("p");
      msg.className = "text-muted text-sm";
      msg.textContent = String(e);
      scanList.replaceChildren(msg);
    }
  });

  const btnManualIp = document.getElementById("btn-manual-ip")!;
  btnManualIp.addEventListener("click", () => {
    const ip = prompt("Enter CubiPal IP address or hostname (e.g. 192.168.1.100 or cubipal-ab12.local):");
    if (ip && ip.trim()) {
      openPairingModal(ip.trim(), "CubiPal", null);
    }
  });

  const btnOpenWeb = document.getElementById("btn-open-web")!;
  btnOpenWeb.addEventListener("click", async () => {
    if (currentDeviceIp) {
      await openUrl(`http://${currentDeviceIp}`);
    }
  });

  const btnUnpair = document.getElementById("btn-unpair")!;
  btnUnpair.addEventListener("click", async () => {
    if (confirm("Are you sure you want to unpair this CubiPal?")) {
      await invoke("unpair_pal");
      await refreshDeviceStatus();
    }
  });

  const skinEl = document.getElementById("spec-skin") as HTMLSelectElement | null;
  const skinError = document.getElementById("skin-error");
  skinEl?.addEventListener("change", async () => {
    if (!skinEl.value) return;
    const wanted = skinEl.value;
    skinError?.classList.add("hidden");
    skinEl.disabled = true;
    try {
      await invoke("set_device_skin", { skin: wanted });
      lastConfirmedSkin = wanted;
    } catch (e) {
      // Show why, and put the dropdown back to what the Pal really has.
      skinEl.value = lastConfirmedSkin ?? "";
      skinErrorAt = Date.now();
      if (skinError) {
        skinError.textContent = `Couldn't change the skin: ${e}`;
        skinError.classList.remove("hidden");
      }
    } finally {
      skinEl.disabled = false;
    }
  });
}

const CARE_NEED_TEXT: Record<string, string> = {
  food: "food",
  fun: "some play",
  energy: "a rest",
  love: "a cuddle",
};

// A short result line under a card ("Yum!", "Friends with Bob"), shown in a
// neutral style and hidden again after a while. Errors use the red line.
const noteTimers = new Map<string, number>();
function showNote(id: string, text: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("hidden", !text);
  window.clearTimeout(noteTimers.get(id));
  if (text) noteTimers.set(id, window.setTimeout(() => el.classList.add("hidden"), 8000));
}

// Shows CubiCare's card, or hides it when the Pal is offline or its
// firmware has no CubiCare.
function renderCare(care: CareState | null) {
  const card = document.getElementById("care-card");
  const body = document.getElementById("care-body");
  const toggle = document.getElementById("toggle-care") as HTMLInputElement | null;
  const status = document.getElementById("care-status");
  if (!card || !body || !toggle || !status) return;
  card.classList.toggle("hidden", !care);
  if (!care) {
    lastConfirmedCare = null;
    return;
  }
  lastConfirmedCare = care.on;
  if (!careBusy) toggle.checked = care.on;
  body.classList.toggle("hidden", !care.on);
  const bars: [string, number][] = [
    ["care-food", care.food],
    ["care-fun", care.fun],
    ["care-energy", care.energy],
    ["care-love", care.love],
  ];
  for (const [id, value] of bars) {
    const bar = document.getElementById(id);
    if (!bar) continue;
    bar.style.width = `${Math.max(0, Math.min(100, value))}%`;
    bar.classList.toggle("low", value < 35);
    bar.parentElement?.setAttribute("aria-label", `${id.slice(5)} ${value} of 100`);
  }
  const paused =
    care.paused === "bedtime"
      ? "Paused for bedtime. "
      : care.paused === "away"
        ? "Paused while it sleeps with nobody at the desk. "
        : "";
  const mood = care.grumpy ? "Feeling neglected (it never leaves, it just misses you). " : "";
  const wants = care.need ? `Would like ${CARE_NEED_TEXT[care.need] ?? care.need}.` : "Happy.";
  status.textContent = paused + mood + wants;
}

function setupCareCard() {
  const toggle = document.getElementById("toggle-care") as HTMLInputElement | null;
  const errorEl = document.getElementById("care-error");
  const showError = (msg: string) => {
    if (!errorEl) return;
    errorEl.textContent = msg;
    errorEl.classList.remove("hidden");
  };

  toggle?.addEventListener("change", async () => {
    const wanted = toggle.checked;
    errorEl?.classList.add("hidden");
    careBusy = true;
    toggle.disabled = true;
    try {
      showNote("care-note", await invoke<string>("set_care_mode", { on: wanted }));
      lastConfirmedCare = wanted;
      document.getElementById("care-body")?.classList.toggle("hidden", !wanted);
    } catch (e) {
      toggle.checked = lastConfirmedCare ?? false;
      showError(`Couldn't change CubiCare: ${e}`);
    } finally {
      careBusy = false;
      toggle.disabled = false;
      await refreshDeviceStatus();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-care]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const action = btn.dataset.care!;
      errorEl?.classList.add("hidden");
      btn.disabled = true;
      try {
        showNote("care-note", await invoke<string>("care_action", { action }));
      } catch (e) {
        // "Not hungry right now", "Still eating", "CubiCare is off" are the
        // Pal's answers, not failures: show them as a note. Only a Pal that
        // can't be reached is an error.
        if (`${e}`.startsWith("Couldn't reach")) showError(`${e}`);
        else showNote("care-note", `${e}`);
      } finally {
        btn.disabled = false;
        await refreshDeviceStatus();
      }
    });
  });
}

// Shows the Profiles card, or hides it when the Pal is offline or its
// firmware has no profiles. The dropdown is left alone while it has focus.
let lastProfiles: ProfilesState | null = null;

function renderProfiles(profiles: ProfilesState | null) {
  lastProfiles = profiles;
  const card = document.getElementById("profiles-card");
  const select = document.getElementById("profile-select") as HTMLSelectElement | null;
  const status = document.getElementById("profile-status");
  if (!card || !select || !status) return;
  card.classList.toggle("hidden", !profiles);
  if (!profiles) return;
  if (document.activeElement !== select) {
    const keep = select.value !== "" ? select.value : String(Math.max(profiles.active, 0));
    select.replaceChildren(
      ...profiles.slots.map((s) => {
        const o = document.createElement("option");
        o.value = String(s.slot);
        o.textContent = `${s.slot + 1}. ${s.empty ? "(empty)" : s.name}${s.slot === profiles.def ? " (my defaults)" : ""}`;
        return o;
      }),
    );
    select.value = keep;
  }
  const active = profiles.slots.find((s) => s.slot === profiles.active);
  status.textContent = active
    ? `Using ${active.name}${profiles.modified ? " (changed since)" : ""}`
    : "Save your Pal's settings and switch between them.";
}

function setupProfilesCard() {
  const select = document.getElementById("profile-select") as HTMLSelectElement | null;
  const nameEl = document.getElementById("profile-name") as HTMLInputElement | null;
  const errorEl = document.getElementById("profile-error");
  const run = async (btnId: string, call: () => Promise<string | void>) => {
    const btn = document.getElementById(btnId) as HTMLButtonElement | null;
    btn?.addEventListener("click", async () => {
      errorEl?.classList.add("hidden");
      btn.disabled = true;
      try {
        showNote("profile-note", (await call()) ?? "");
      } catch (e) {
        if (errorEl) {
          errorEl.textContent = `${e}`;
          errorEl.classList.remove("hidden");
        }
      } finally {
        btn.disabled = false;
        await refreshDeviceStatus();
      }
    });
  };
  const slot = () => Number(select?.value ?? 0);
  run("btn-profile-apply", () => invoke<string>("apply_profile", { slot: String(slot()) }));
  run("btn-profile-save", async () => {
    // Saving over a used slot replaces what it holds: ask first.
    const old = lastProfiles?.slots.find((x) => x.slot === slot());
    if (old && !old.empty && !confirm(`Replace "${old.name}" with your Pal's current settings?`)) return;
    const msg = await invoke<string>("save_profile", { slot: slot(), name: nameEl?.value ?? "" });
    if (nameEl) nameEl.value = "";
    return msg;
  });
  run("btn-profile-default", () => invoke<string>("set_default_profile", { slot: slot() }));
  run("btn-profile-restore", () => invoke<string>("apply_profile", { slot: "default" }));
  run("btn-profile-delete", async () => {
    const old = lastProfiles?.slots.find((x) => x.slot === slot());
    if (!old || old.empty || !confirm(`Delete "${old.name}"?`)) return;
    return invoke<string>("delete_profile", { slot: slot() });
  });
  run("btn-profile-factory", async () => {
    if (
      !confirm(
        "Go back to the factory settings? This switches CubiCare off, turns sound on and the bedtime schedule off. WiFi, names, pairing, time zone, clock, eye height and saved profiles are kept.",
      )
    )
      return;
    return invoke<string>("apply_profile", { slot: "factory" });
  });
}

// What the Pal's last message to a friend came to, in plain words.
const MESSAGE_STATUS: Record<string, string> = {
  sending: "sending...",
  delivered: "delivered",
  busy: "they are busy right now, try again in a few seconds",
  bedtime: "they are asleep for the night",
  failed: "couldn't reach them",
};

// Signal strength, not a place: how the "Add a friend" list describes a Pal.
const NEAR_PLAIN: Record<string, string> = { desk: "very close", nearby: "nearby", far: "far" };

let messageSent = false;

const NEAR_TEXT: Record<string, string> = {
  desk: "at your desk",
  nearby: "nearby",
  far: "far away",
  away: "not around",
};

// Refills a dropdown unless the user is in it, keeping the chosen value.
function fillSelect(select: HTMLSelectElement, items: { value: string; label: string }[]) {
  if (document.activeElement === select) return;
  const keep = select.value;
  select.replaceChildren(
    ...items.map((i) => {
      const o = document.createElement("option");
      o.value = i.value;
      o.textContent = i.label;
      return o;
    }),
  );
  if (items.some((i) => i.value === keep)) select.value = keep;
}

// Shows the Friends card, or hides it when the Pal is offline or its
// firmware has no PalLink.
function renderPals(pals: PalsState | null) {
  const card = document.getElementById("pals-card");
  const status = document.getElementById("pals-status");
  const list = document.getElementById("pals-friends");
  const to = document.getElementById("pals-to") as HTMLSelectElement | null;
  const add = document.getElementById("pals-add") as HTMLSelectElement | null;
  if (!card || !status || !list || !to || !add) return;
  card.classList.toggle("hidden", !pals);
  if (!pals) return;
  const parts: string[] = [];
  if (!pals.on) parts.push("Talking to other Pals is off (turn it on in Open Web Control)");
  else if (!pals.running) parts.push("Waiting for WiFi");
  else parts.push(pals.nearby.length ? `${pals.nearby.length} Pal(s) around` : "No other Pals heard");
  if (pals.me && pals.on) parts.push(`This Pal is "Pal ${pals.me}" in other Pals' lists`);
  if (pals.quietFor) parts.push(`Quiet while ${pals.quietFor} is focusing`);
  if (pals.code) {
    parts.push(
      `My friend code: ${pals.code.slice(0, 3)} ${pals.code.slice(3)} (Pal ${pals.me ?? ""}, valid for another ${Math.max(1, pals.codeSec ?? 0)} s)`,
    );
  } else if (pals.codeLost === "tries") {
    parts.push('The friend code was used up by wrong tries. Press "Show my friend code" again');
  } else if (pals.codeLost === "expired") {
    parts.push('The friend code expired. Press "Show my friend code" again');
  }
  if (pals.outbox) parts.push(`Last message: ${MESSAGE_STATUS[pals.outbox.status] ?? pals.outbox.status}`);
  status.textContent = parts.join(". ");
  // Keep the typed message until it is delivered, so a busy or sleeping
  // friend doesn't cost the user a retype.
  if (messageSent && pals.outbox) {
    if (pals.outbox.status === "delivered") {
      const box = document.getElementById("pals-message") as HTMLInputElement | null;
      if (box) box.value = "";
      messageSent = false;
    } else if (pals.outbox.status !== "sending") {
      messageSent = false;
    }
  }

  list.replaceChildren(
    ...pals.friends.map((f) => {
      const li = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = `${f.label || f.name}: ${NEAR_TEXT[f.near] ?? f.near}${f.focus ? ", focusing" : ""}`;
      const remove = document.createElement("button");
      remove.className = "btn btn-secondary text-xs";
      remove.textContent = "Remove";
      remove.addEventListener("click", () => {
        if (!confirm(`Stop being friends with ${f.label || f.name}?`)) return;
        runPalsCall(remove, () => invoke<string>("remove_pal_friend", { id: f.id }));
      });
      li.append(label, remove);
      return li;
    }),
  );
  fillSelect(
    to,
    pals.friends.map((f) => ({ value: f.id, label: f.label || f.name })),
  );
  fillSelect(
    add,
    pals.nearby
      .filter((n) => !n.friend)
      .map((n) => ({
        value: n.id,
        label: `Pal ${n.id.slice(-4)}${n.name ? ` (${n.name})` : ""} - ${NEAR_PLAIN[n.bucket] ?? n.bucket}`,
      })),
  );
}

async function runPalsCall(btn: HTMLButtonElement, call: () => Promise<string | void>) {
  const errorEl = document.getElementById("pals-error");
  errorEl?.classList.add("hidden");
  btn.disabled = true;
  try {
    showNote("pals-note", (await call()) ?? "");
  } catch (e) {
    if (errorEl) {
      errorEl.textContent = `${e}`;
      errorEl.classList.remove("hidden");
    }
  } finally {
    btn.disabled = false;
    await refreshDeviceStatus();
  }
}

function setupPalsCard() {
  const to = document.getElementById("pals-to") as HTMLSelectElement | null;
  const add = document.getElementById("pals-add") as HTMLSelectElement | null;
  const message = document.getElementById("pals-message") as HTMLInputElement | null;
  const code = document.getElementById("pals-code") as HTMLInputElement | null;
  const bind = (id: string, call: () => Promise<string | void>) => {
    const btn = document.getElementById(id) as HTMLButtonElement | null;
    btn?.addEventListener("click", () => runPalsCall(btn, call));
  };
  bind("btn-pals-send", async () => {
    const msg = await invoke<string>("send_pal_message", { to: to?.value ?? "", text: message?.value ?? "" });
    messageSent = true; // the box is cleared once the Pal reports "delivered"
    return msg;
  });
  bind("btn-pals-play", () => invoke<string>("invite_pal_play", { to: to?.value ?? "" }));
  bind("btn-pals-add", async () => {
    const msg = await invoke<string>("add_pal_friend", { id: add?.value ?? "", code: code?.value ?? "" });
    if (code) code.value = "";
    return msg;
  });
  bind("btn-pals-code", () => invoke<string>("show_friend_code"));
}

function setupPairingModal() {
  const modal = document.getElementById("pairing-modal")!;
  const btnClose = document.getElementById("btn-modal-close")!;
  const btnCancel = document.getElementById("btn-modal-cancel")!;
  const btnPair = document.getElementById("btn-modal-pair") as HTMLButtonElement;
  const inputCode = document.getElementById("input-pairing-code") as HTMLInputElement;
  const targetIpInput = document.getElementById("modal-target-ip") as HTMLInputElement;
  const targetIdInput = document.getElementById("modal-target-id") as HTMLInputElement;
  const errorMsg = document.getElementById("pairing-error-msg")!;

  const closeModal = () => {
    modal.classList.add("hidden");
    inputCode.value = "";
    errorMsg.classList.add("hidden");
    btnPair.disabled = false;
    // Return focus to whatever opened the dialog (e.g. the Pair button).
    pairingModalOpener?.focus();
    pairingModalOpener = null;
  };

  btnClose.addEventListener("click", closeModal);
  btnCancel.addEventListener("click", closeModal);

  // Keyboard: Esc closes, Enter in the code field submits, Tab stays in the dialog.
  modal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeModal();
    } else if (e.key === "Enter" && e.target === inputCode && !btnPair.disabled) {
      e.preventDefault();
      btnPair.click();
    } else if (e.key === "Tab") {
      const focusable = Array.from(
        modal.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([type=hidden])")
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  // Auto-format "XXXX XXXX"
  inputCode.addEventListener("input", () => {
    let raw = inputCode.value.replace(/\D/g, "");
    if (raw.length > 4) {
      raw = raw.slice(0, 4) + " " + raw.slice(4, 8);
    }
    inputCode.value = raw;
  });

  btnPair.addEventListener("click", async () => {
    const ip = targetIpInput.value;
    const id = targetIdInput.value || null;
    const code = inputCode.value.trim();

    if (code.replace(/\s/g, "").length !== 8) {
      errorMsg.textContent = "Please enter all 8 digits shown on your CubiPal.";
      errorMsg.classList.remove("hidden");
      return;
    }

    btnPair.disabled = true;
    errorMsg.classList.add("hidden");

    try {
      const res = await invoke<PairResponse>("pair_pal", { ip, code, id });
      if (res.ok) {
        closeModal();
        const scanCard = document.getElementById("scan-results-card");
        scanCard?.classList.add("hidden");
        await refreshDeviceStatus();
        alert(`Successfully paired with ${res.robot || "CubiPal"}!`);
      } else {
        errorMsg.textContent = res.msg || "Pairing failed.";
        errorMsg.classList.remove("hidden");
        btnPair.disabled = false;
      }
    } catch (err) {
      errorMsg.textContent = String(err);
      errorMsg.classList.remove("hidden");
      btnPair.disabled = false;
    }
  });
}

let pairingModalOpener: HTMLElement | null = null;

function openPairingModal(ip: string, name: string, id: string | null) {
  pairingModalOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const modal = document.getElementById("pairing-modal")!;
  const title = document.getElementById("modal-pal-name")!;
  const targetIpInput = document.getElementById("modal-target-ip") as HTMLInputElement;
  const inputCode = document.getElementById("input-pairing-code") as HTMLInputElement;
  const errorMsg = document.getElementById("pairing-error-msg")!;

  title.textContent = `Pair with ${name}`;
  targetIpInput.value = ip;
  (document.getElementById("modal-target-id") as HTMLInputElement).value =
    id && id !== "unknown" ? id : "";
  inputCode.value = "";
  errorMsg.classList.add("hidden");

  modal.classList.remove("hidden");
  setTimeout(() => inputCode.focus(), 50);
}

// --------------------------------------------------------------------------
// Calendar Integrations (KAN-30 Google, KAN-31 Microsoft, KAN-32 ICS)
// --------------------------------------------------------------------------

function setupCalendarTab() {
  const btnGoogle = document.getElementById("btn-connect-google")!;
  const btnMs = document.getElementById("btn-connect-ms")!;
  const btnIcs = document.getElementById("btn-connect-ics")!;
  const btnRefresh = document.getElementById("btn-refresh-calendar")!;

  btnGoogle.addEventListener("click", async () => {
    try {
      const accs = await invoke<ConnectedAccounts>("get_connected_accounts");
      if (accs.google_connected) {
        if (confirm("Disconnect Google Calendar?")) {
          await invoke("disconnect_google_account");
          await refreshConnectedAccounts();
          await syncAndPreviewEvents();
        }
      } else {
        btnGoogle.textContent = "Authorizing...";
        btnGoogle.setAttribute("disabled", "true");
        try {
          await invoke("connect_google_account", { customClientId: null });
          await refreshConnectedAccounts();
          await syncAndPreviewEvents();
        } catch (err) {
          alert("Google authorization failed: " + err);
          await refreshConnectedAccounts();
        } finally {
          btnGoogle.removeAttribute("disabled");
        }
      }
    } catch (err) {
      console.error(err);
    }
  });

  btnMs.addEventListener("click", async () => {
    try {
      const accs = await invoke<ConnectedAccounts>("get_connected_accounts");
      if (accs.microsoft_connected) {
        if (confirm("Disconnect Microsoft 365 Calendar?")) {
          await invoke("disconnect_microsoft_account");
          await refreshConnectedAccounts();
          await syncAndPreviewEvents();
        }
      } else {
        btnMs.textContent = "Authorizing...";
        btnMs.setAttribute("disabled", "true");
        try {
          await invoke("connect_microsoft_account", { customClientId: null });
          await refreshConnectedAccounts();
          await syncAndPreviewEvents();
        } catch (err) {
          alert("Microsoft authorization failed: " + err);
          await refreshConnectedAccounts();
        } finally {
          btnMs.removeAttribute("disabled");
        }
      }
    } catch (err) {
      console.error(err);
    }
  });

  btnIcs.addEventListener("click", async () => {
    try {
      const accs = await invoke<ConnectedAccounts>("get_connected_accounts");
      if (accs.ics_url) {
        if (confirm(`Remove private calendar feed?\n\n${accs.ics_url}`)) {
          await invoke("disconnect_ics");
          await refreshConnectedAccounts();
          await syncAndPreviewEvents();
        }
      } else {
        const url = prompt(
          "Enter private calendar feed URL (.ics or webcal:// from Apple Calendar, Fastmail, Nextcloud, etc.):"
        );
        if (url && url.trim()) {
          try {
            await invoke("set_ics_url", { url: url.trim() });
            await refreshConnectedAccounts();
            await syncAndPreviewEvents();
          } catch (err) {
            alert("Failed to save ICS feed: " + err);
          }
        }
      }
    } catch (err) {
      console.error(err);
    }
  });

  btnRefresh.addEventListener("click", () => {
    syncAndPreviewEvents();
  });

  // The Private Mode / filter toggles are handled once, in
  // setupRemindersTab: save first, then sync. A second listener here used to
  // trigger a push before the new setting was saved, so the Pal could get
  // real titles right after Private Mode was switched on.
}

async function refreshConnectedAccounts() {
  try {
    const accs = await invoke<ConnectedAccounts>("get_connected_accounts");

    const googleStatus = document.getElementById("google-status");
    const btnGoogle = document.getElementById("btn-connect-google") as HTMLButtonElement | null;
    if (googleStatus && btnGoogle) {
      if (accs.google_connected) {
        googleStatus.textContent = "Connected via OAuth (PKCE)";
        googleStatus.className = "text-success text-sm";
        btnGoogle.textContent = "Disconnect";
        btnGoogle.className = "btn btn-danger text-xs";
      } else {
        googleStatus.textContent = "Not connected";
        googleStatus.className = "text-muted text-sm";
        btnGoogle.textContent = "Connect";
        btnGoogle.className = "btn btn-secondary";
      }
    }

    const msStatus = document.getElementById("ms-status");
    const btnMs = document.getElementById("btn-connect-ms") as HTMLButtonElement | null;
    if (msStatus && btnMs) {
      btnMs.disabled = false;
      if (!accs.microsoft_available && !accs.microsoft_connected) {
        // This build has no Microsoft client ID yet (KAN-39).
        msStatus.textContent = "Outlook / Microsoft 365 support is coming soon";
        msStatus.className = "text-muted text-sm";
        btnMs.textContent = "Coming Soon";
        btnMs.className = "btn btn-secondary";
        btnMs.disabled = true;
      } else if (accs.microsoft_connected) {
        msStatus.textContent = "Connected via Microsoft Entra";
        msStatus.className = "text-success text-sm";
        btnMs.textContent = "Disconnect";
        btnMs.className = "btn btn-danger text-xs";
      } else {
        msStatus.textContent = "Not connected";
        msStatus.className = "text-muted text-sm";
        btnMs.textContent = "Connect";
        btnMs.className = "btn btn-secondary";
      }
    }

    const icsStatus = document.getElementById("ics-status");
    const btnIcs = document.getElementById("btn-connect-ics") as HTMLButtonElement | null;
    if (icsStatus && btnIcs) {
      if (accs.ics_url) {
        icsStatus.textContent = `Configured: ${accs.ics_url}`;
        icsStatus.className = "text-success text-sm";
        btnIcs.textContent = "Remove Link";
        btnIcs.className = "btn btn-danger text-xs";
      } else {
        icsStatus.textContent = "Subscribe to Apple Calendar, Fastmail, or Nextcloud";
        icsStatus.className = "text-muted text-sm";
        btnIcs.textContent = "Add Link";
        btnIcs.className = "btn btn-secondary";
      }
    }
  } catch (err) {
    console.error("Failed to query connected accounts:", err);
  }
}

function getSelectedLeadTime(): number {
  const selected = document.querySelector<HTMLInputElement>('input[name="lead-time"]:checked');
  return selected ? parseInt(selected.value, 10) || 5 : 5;
}

async function loadCalendarSyncConfig() {
  try {
    const config = await invoke<CalendarSyncConfig>("get_calendar_sync_config");
    const togglePrivate = document.getElementById("toggle-private-mode") as HTMLInputElement | null;
    const toggleAllDay = document.getElementById("toggle-skip-allday") as HTMLInputElement | null;
    const toggleTentative = document.getElementById("toggle-skip-tentative") as HTMLInputElement | null;

    if (togglePrivate) togglePrivate.checked = config.private_mode;
    if (toggleAllDay) toggleAllDay.checked = config.skip_all_day;
    if (toggleTentative) toggleTentative.checked = config.skip_tentative;

    const leadRadio = document.querySelector<HTMLInputElement>(`input[name="lead-time"][value="${config.leadTimeMin}"]`);
    if (leadRadio) leadRadio.checked = true;
  } catch (err) {
    console.warn("Failed to load sync config:", err);
  }
}

async function persistCurrentSyncConfig() {
  const togglePrivate = document.getElementById("toggle-private-mode") as HTMLInputElement | null;
  const toggleAllDay = document.getElementById("toggle-skip-allday") as HTMLInputElement | null;
  const toggleTentative = document.getElementById("toggle-skip-tentative") as HTMLInputElement | null;

  const config: CalendarSyncConfig = {
    private_mode: togglePrivate ? togglePrivate.checked : false,
    skip_all_day: toggleAllDay ? toggleAllDay.checked : true,
    skip_tentative: toggleTentative ? toggleTentative.checked : true,
    leadTimeMin: getSelectedLeadTime(),
  };

  try {
    await invoke("save_calendar_sync_config", { config });
  } catch (err) {
    alert("Couldn't save your calendar settings: " + err);
  }
}

function setupRemindersTab() {
  const btnTestChime = document.getElementById("btn-test-chime");
  const chimeStatus = document.getElementById("chime-status");
  if (btnTestChime) {
    btnTestChime.addEventListener("click", async () => {
      btnTestChime.setAttribute("disabled", "true");
      btnTestChime.textContent = "Chiming...";
      chimeStatus?.classList.add("hidden");
      try {
        // Plays the meeting chime (firmware 1.1.0+); older firmware shows a
        // test message instead, and the backend says which happened.
        const result = await invoke<string>("test_device_chime");
        showChimeStatus(result, false);
      } catch (err) {
        showChimeStatus(`Couldn't play the chime: ${err}`, true);
      } finally {
        btnTestChime.removeAttribute("disabled");
        btnTestChime.textContent = "Play Test Chime";
      }
    });
  }
  function showChimeStatus(text: string, isError: boolean) {
    if (!chimeStatus) return;
    chimeStatus.textContent = text;
    chimeStatus.className = `text-xs mt-2 ${isError ? "text-danger" : "text-muted"}`;
  }

  // Settings changes: save first (saving also starts the background push
  // with the new settings), then refresh the preview without a second push.
  const onSettingChanged = async () => {
    await persistCurrentSyncConfig();
    await syncAndPreviewEvents(false);
  };

  document.querySelectorAll<HTMLInputElement>('input[name="lead-time"]').forEach((radio) => {
    radio.addEventListener("change", onSettingChanged);
  });

  const togglePrivate = document.getElementById("toggle-private-mode");
  const toggleAllDay = document.getElementById("toggle-skip-allday");
  const toggleTentative = document.getElementById("toggle-skip-tentative");

  [togglePrivate, toggleAllDay, toggleTentative].forEach((el) => {
    el?.addEventListener("change", onSettingChanged);
  });
}

function renderEventsPreview(events: CalendarEvent[]) {
  const previewContainer = document.getElementById("calendar-events-preview");
  if (!previewContainer) return;

  if (events.length === 0) {
    previewContainer.innerHTML = `<p class="text-muted text-xs py-2">No upcoming meetings found for the selected filters.</p>`;
  } else {
    previewContainer.innerHTML = "";
    events.slice(0, 10).forEach((evt) => {
      const row = document.createElement("div");
      row.className = "event-row";

      const badgeClass =
        evt.source === "google"
          ? "badge-google"
          : evt.source === "microsoft"
          ? "badge-microsoft"
          : "badge-ics";

      const sourceLabel =
        evt.source === "google"
          ? "Google"
          : evt.source === "microsoft"
          ? "Outlook"
          : "ICS";

      const timeStr = formatEventTime(evt.start, evt.end);

      row.innerHTML = `
        <div class="event-details">
          <strong>${escapeHtml(evt.title)}</strong>
          <span class="event-time">${timeStr}</span>
        </div>
        <span class="event-badge ${badgeClass}">${sourceLabel}</span>
      `;
      previewContainer.appendChild(row);
    });
  }
}

// Fetches events for the preview. With `pushToPal` it also asks the sync
// engine to push to the Pal now (manual "Sync Now", account changes).
async function syncAndPreviewEvents(pushToPal = true) {
  const previewContainer = document.getElementById("calendar-events-preview");
  const btnRefresh = document.getElementById("btn-refresh-calendar") as HTMLButtonElement | null;
  if (!previewContainer) return;

  if (btnRefresh) {
    btnRefresh.disabled = true;
    btnRefresh.textContent = "Syncing...";
  }

  try {
    const togglePrivate = document.getElementById("toggle-private-mode") as HTMLInputElement | null;
    const toggleAllDay = document.getElementById("toggle-skip-allday") as HTMLInputElement | null;
    const toggleTentative = document.getElementById("toggle-skip-tentative") as HTMLInputElement | null;

    const settings: CalendarSyncSettings = {
      private_mode: togglePrivate ? togglePrivate.checked : false,
      skip_all_day: toggleAllDay ? toggleAllDay.checked : true,
      skip_tentative: toggleTentative ? toggleTentative.checked : true,
    };

    const events = await invoke<CalendarEvent[]>("sync_calendar_events", { settings });
    renderEventsPreview(events);

    // Push to the paired CubiPal with the saved settings (KAN-33)
    if (pushToPal) await invoke("trigger_calendar_sync");
  } catch (err) {
    const p = document.createElement("p");
    p.className = "text-danger text-xs py-2";
    p.textContent = `Sync failed: ${err}`;
    previewContainer.replaceChildren(p);
  } finally {
    if (btnRefresh) {
      btnRefresh.disabled = false;
      btnRefresh.textContent = "Sync Now";
    }
  }
}

function formatEventTime(startSec: number, endSec: number): string {
  const start = new Date(startSec * 1000);
  const end = new Date(endSec * 1000);
  const now = new Date();

  const isToday =
    start.getFullYear() === now.getFullYear() &&
    start.getMonth() === now.getMonth() &&
    start.getDate() === now.getDate();

  const dateLabel = isToday
    ? "Today"
    : start.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

  const timeStart = start.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const timeEnd = end.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

  return `${dateLabel} • ${timeStart} - ${timeEnd}`;
}

function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

async function setupTrayListeners() {
  await listen("sync-now", () => {
    syncAndPreviewEvents();
  });

  await listen("open-device-web", async () => {
    if (currentDeviceIp) {
      await openUrl(`http://${currentDeviceIp}`);
    }
  });

  await listen<number>("start-timer", async (event) => {
    const mins = event.payload;
    try {
      await invoke("start_device_timer", { minutes: mins, label: mins > 0 ? "Focus" : "" });
      if (mins > 0) {
        alert(`Started ${mins}-minute focus timer on your CubiPal!`);
      } else {
        alert("Focus timer cancelled.");
      }
      await refreshDeviceStatus();
    } catch (e) {
      alert("Failed to start timer: " + e);
    }
  });

  await listen<CalendarEvent[]>("calendar-events-updated", (event) => {
    renderEventsPreview(event.payload);
  });

  // Background sync failures (expired sign-in, feed down): the Pal keeps
  // its last events, and the preview says why.
  await listen<string>("calendar-sync-error", (event) => {
    const preview = document.getElementById("calendar-events-preview");
    if (!preview) return;
    const p = document.createElement("p");
    p.className = "text-danger text-xs py-2";
    p.textContent = `Sync failed: ${event.payload}`;
    preview.replaceChildren(p);
    refreshConnectedAccounts();
  });

  // Desktop app self-update: tray "Check for Updates..." and the daily background check.
  await listen("check-desktop-updates", async () => {
    try {
      const info = await invoke<DesktopUpdateInfo | null>("check_desktop_update");
      await offerDesktopUpdate(info, true);
    } catch (e) {
      alert("Couldn't check for app updates: " + e);
    }
  });

  // The backend only runs the background check while Automatic Updates is on.
  await listen<DesktopUpdateInfo>("desktop-update-available", async (event) => {
    await offerDesktopUpdate(event.payload, false);
  });

  // Tray "Custom Focus...": ask for the minutes, then start the Pal's timer.
  await listen("custom-focus", () => openFocusModal());
}

// --------------------------------------------------------------------------
// Custom Focus dialog (TST-15)
// --------------------------------------------------------------------------

function openFocusModal() {
  const modal = document.getElementById("focus-modal")!;
  const input = document.getElementById("input-focus-minutes") as HTMLInputElement;
  const errorMsg = document.getElementById("focus-error-msg")!;
  errorMsg.classList.add("hidden");
  modal.classList.remove("hidden");
  setTimeout(() => {
    input.focus();
    input.select();
  }, 50);
}

function setupFocusModal() {
  const modal = document.getElementById("focus-modal")!;
  const input = document.getElementById("input-focus-minutes") as HTMLInputElement;
  const errorMsg = document.getElementById("focus-error-msg")!;
  const btnStart = document.getElementById("btn-focus-start") as HTMLButtonElement;

  const close = () => {
    modal.classList.add("hidden");
    btnStart.disabled = false;
  };
  const showError = (msg: string) => {
    errorMsg.textContent = msg;
    errorMsg.classList.remove("hidden");
  };

  document.getElementById("btn-focus-close")!.addEventListener("click", close);
  document.getElementById("btn-focus-cancel")!.addEventListener("click", close);
  modal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter" && e.target === input && !btnStart.disabled) {
      e.preventDefault();
      btnStart.click();
    }
  });

  btnStart.addEventListener("click", async () => {
    const minutes = Number(input.value);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) {
      showError("Enter a whole number of minutes from 1 to 180.");
      return;
    }
    btnStart.disabled = true;
    errorMsg.classList.add("hidden");
    try {
      await invoke("start_device_timer", { minutes, label: "Focus" });
      close();
      await refreshDeviceStatus();
    } catch (err) {
      showError(`Couldn't start the timer: ${err}`);
      btnStart.disabled = false;
    }
  });
}

// --------------------------------------------------------------------------
// General tab: Launch at Startup and Automatic Updates (TST-14)
// --------------------------------------------------------------------------

async function setupGeneralTab() {
  const autostart = document.getElementById("toggle-autostart") as HTMLInputElement | null;
  const autoUpdate = document.getElementById("toggle-autoupdate") as HTMLInputElement | null;
  const versionEl = document.getElementById("app-version");

  try {
    const s = await invoke<GeneralSettings>("get_general_settings");
    if (autostart) autostart.checked = s.autostart;
    if (autoUpdate) autoUpdate.checked = s.auto_update;
    if (versionEl) versionEl.textContent = `Version ${s.app_version}`;
  } catch (err) {
    console.warn("Failed to load general settings:", err);
  }

  autostart?.addEventListener("change", async () => {
    const wanted = autostart.checked;
    autostart.disabled = true;
    try {
      // Show what the OS actually has now.
      autostart.checked = await invoke<boolean>("set_autostart", { enabled: wanted });
    } catch (err) {
      autostart.checked = !wanted;
      alert(String(err));
    } finally {
      autostart.disabled = false;
    }
  });

  autoUpdate?.addEventListener("change", async () => {
    const wanted = autoUpdate.checked;
    try {
      await invoke("set_auto_update", { enabled: wanted });
    } catch (err) {
      autoUpdate.checked = !wanted;
      alert(String(err));
    }
  });
}

let desktopUpdatePromptOpen = false;

async function offerDesktopUpdate(info: DesktopUpdateInfo | null, manual: boolean) {
  if (!info) {
    if (manual) alert("CubiPal Desktop is up to date.");
    return;
  }
  if (desktopUpdatePromptOpen) return;
  desktopUpdatePromptOpen = true;
  try {
    await invoke("show_preferences_window");
    if (
      confirm(
        `CubiPal Desktop ${info.version} is available (you have ${info.current_version}).\n\nInstall it now? The app will restart.`
      )
    ) {
      await invoke("install_desktop_update");
    }
  } catch (e) {
    alert("App update failed: " + e);
  } finally {
    desktopUpdatePromptOpen = false;
  }
}

// --------------------------------------------------------------------------
// OTA Firmware Updates (KAN-26)
// --------------------------------------------------------------------------

async function checkFirmwareUpdate() {
  const otaCard = document.getElementById("ota-card");
  if (!otaCard) return;
  const titleEl = document.getElementById("ota-title");
  const descEl = document.getElementById("ota-desc");
  const btnInstall = document.getElementById("btn-install-ota") as HTMLButtonElement | null;

  const btnNotes = document.getElementById("btn-ota-notes");
  const btnRecover = document.getElementById("btn-ota-recover");
  // Don't touch the card while an update is running.
  if (otaInProgress) return;

  try {
    const info = await invoke<FirmwareUpdateInfo>("check_firmware_update", { force: false });
    if (info.available && info.latest_version) {
      // An update exists. It can be installed unless the backend says why not
      // (e.g. the Pal doesn't report its board type).
      firmwareUpdateReady = !info.blocked_reason;
      otaNotesUrl = info.notes_url;
      otaRecoverUrl = info.recover_url;
      if (titleEl) titleEl.textContent = `Firmware v${info.latest_version} Available`;
      const current =
        info.current_version === "unknown version"
          ? "We can't tell which firmware version your Pal has."
          : `Your Pal has firmware ${info.current_version}.`;
      if (descEl) {
        descEl.textContent = info.blocked_reason
          ? `${current} ${info.blocked_reason}`
          : `${current} Update over Wi-Fi; the download is checked against its published size and SHA-256 checksum.`;
      }
      // A fresh offer gets a fresh button (TR2-08).
      resetOtaInstallUi();
      if (btnInstall) btnInstall.classList.toggle("hidden", !firmwareUpdateReady);
      btnRecover?.classList.toggle("hidden", !otaRecoverUrl);
      btnNotes?.classList.toggle("hidden", !otaNotesUrl);
      otaCard.classList.remove("hidden");
    } else {
      firmwareUpdateReady = false;
      otaCard.classList.add("hidden");
    }
  } catch {
    firmwareUpdateReady = false;
    otaCard.classList.add("hidden");
  }
}

/** Puts the Install button and the progress box back to their starting state. */
function resetOtaInstallUi() {
  const btnInstall = document.getElementById("btn-install-ota") as HTMLButtonElement | null;
  const progressBox = document.getElementById("ota-progress-box");
  const progressBar = document.getElementById("ota-progress-bar");
  const progressText = document.getElementById("ota-progress-text");
  if (btnInstall) {
    btnInstall.disabled = false;
    btnInstall.textContent = "Install Update";
  }
  progressBox?.classList.add("hidden");
  if (progressBar) progressBar.style.width = "0%";
  if (progressText) {
    progressText.textContent = "Preparing...";
    progressText.classList.remove("text-danger");
  }
}

function setupOta() {
  const btnInstall = document.getElementById("btn-install-ota") as HTMLButtonElement | null;
  const progressBox = document.getElementById("ota-progress-box");
  const progressBar = document.getElementById("ota-progress-bar");
  const progressText = document.getElementById("ota-progress-text");

  document.getElementById("btn-ota-recover")?.addEventListener("click", async () => {
    if (otaRecoverUrl) await openUrl(otaRecoverUrl);
  });
  document.getElementById("btn-ota-notes")?.addEventListener("click", async () => {
    if (otaNotesUrl) await openUrl(otaNotesUrl);
  });

  if (btnInstall) {
    btnInstall.addEventListener("click", async () => {
      if (!firmwareUpdateReady) return;
      if (
        !confirm(
          "Install firmware update on your CubiPal now?\n\nThe download is checked (size and SHA-256) before it is sent to your Pal. Your Pal installs it over Wi-Fi and restarts.\n\nThe update won't start while a focus timer is running or a meeting is about to start."
        )
      ) {
        return;
      }
      btnInstall.disabled = true;
      btnInstall.textContent = "Updating...";
      otaInProgress = true;
      if (progressBox) progressBox.classList.remove("hidden");

      try {
        await invoke("install_firmware_update", { force: false });
      } catch (err) {
        otaInProgress = false;
        // The backend names the failed stage and the Pal's own reason; keep it
        // visible in the card rather than in a passing alert (TST-19).
        if (progressText) {
          progressText.textContent = String(err);
          progressText.classList.add("text-danger");
        }
        btnInstall.disabled = false;
        btnInstall.textContent = "Retry Update";
      }
    });
  }

  listen<OtaProgress>("ota-progress", (event) => {
    const p = event.payload;
    if (progressBox) progressBox.classList.remove("hidden");
    if (progressBar) progressBar.style.width = `${p.percent}%`;
    if (progressText) {
      progressText.textContent = p.message;
      progressText.classList.toggle("text-danger", p.stage === "error");
    }

    if (p.stage === "completed") {
      if (btnInstall) {
        btnInstall.textContent = "Updated!";
      }
      // The Pal is rebooting. Once it answers again its version is checked
      // afresh, which hides the card or offers the next update with a reset
      // Install button (TR2-08).
      setTimeout(async () => {
        otaInProgress = false;
        lastFirmwareCheckAt = 0;
        resetOtaInstallUi();
        document.getElementById("ota-card")?.classList.add("hidden");
        await refreshDeviceStatus();
      }, 5000);
    } else if (p.stage === "error") {
      otaInProgress = false;
      if (btnInstall) {
        btnInstall.disabled = false;
        btnInstall.textContent = "Retry Update";
      }
    }
  });
}
