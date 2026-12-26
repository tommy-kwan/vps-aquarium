import './styles.css';
import { startleNear, stepSimulation, syncFishEntities } from './fish';
import {
  cpuToSpeedFactor,
  cpuToTailFreqHz,
  EXITED_MIN_SIZE_PX,
  formatBytes,
  formatRate,
  formatUptime,
  isNightInHongKong,
  memoryToSizePx,
} from './mapping';
import { renderTank } from './renderer';
import { drawSparkline } from './sparkline';
import type {
  Bubble,
  ContainerSample,
  FilterMode,
  FishEntity,
  FoodPellet,
  HistoryPoint,
  LightingMode,
  TankSnapshot,
  TimelineBucket,
} from './types';

// DOM Elements
const canvas = document.getElementById('tank-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const stage = document.getElementById('tank-stage') as HTMLElement;
const tooltip = document.getElementById('hover-tooltip') as HTMLElement;
const feedToast = document.getElementById('feed-toast') as HTMLElement;

const badgeMode = document.getElementById('badge-mode') as HTMLElement;
const badgeStale = document.getElementById('badge-stale') as HTMLElement;
const badgeHistory = document.getElementById('badge-history') as HTMLElement;
const statRunning = document.getElementById('stat-running') as HTMLElement;
const statCpu = document.getElementById('stat-cpu') as HTMLElement;
const statMem = document.getElementById('stat-mem') as HTMLElement;
const statUnhealthy = document.getElementById('stat-unhealthy') as HTMLElement;
const statUpdated = document.getElementById('stat-updated') as HTMLElement;

const searchInput = document.getElementById('search-input') as HTMLInputElement;
const btnFeed = document.getElementById('btn-feed') as HTMLButtonElement;
const btnLabels = document.getElementById('btn-labels') as HTMLButtonElement;
const btnPause = document.getElementById('btn-pause') as HTMLButtonElement;
const btnLighting = document.getElementById('btn-lighting') as HTMLButtonElement;
const btnSnapshot = document.getElementById('btn-snapshot') as HTMLButtonElement;
const btnGuest = document.getElementById('btn-guest') as HTMLButtonElement;

const detailPanel = document.getElementById('detail-panel') as HTMLElement;
const panelName = document.getElementById('panel-name') as HTMLElement;
const panelImage = document.getElementById('panel-image') as HTMLElement;
const panelStatus = document.getElementById('panel-status') as HTMLElement;
const panelUptime = document.getElementById('panel-uptime') as HTMLElement;
const panelRestarts = document.getElementById('panel-restarts') as HTMLElement;
const panelCpu = document.getElementById('panel-cpu') as HTMLElement;
const panelMem = document.getElementById('panel-mem') as HTMLElement;
const panelNet = document.getElementById('panel-net') as HTMLElement;
const panelBlk = document.getElementById('panel-blk') as HTMLElement;
const btnFavorite = document.getElementById('btn-favorite') as HTMLButtonElement;
const btnClosePanel = document.getElementById('btn-close-panel') as HTMLButtonElement;
const nicknameInput = document.getElementById('nickname-input') as HTMLInputElement;
const btnSaveNickname = document.getElementById('btn-save-nickname') as HTMLButtonElement;
const sparkCpu = document.getElementById('spark-cpu') as HTMLCanvasElement;
const sparkMem = document.getElementById('spark-mem') as HTMLCanvasElement;

const timelineLabel = document.getElementById('timeline-label') as HTMLElement;
const timelineScrubber = document.getElementById('timeline-scrubber') as HTMLInputElement;
const btnBackLive = document.getElementById('btn-back-live') as HTMLButtonElement;

// State
let width = 800;
let height = 500;
let dpr = 1;
let latestSnapshot: TankSnapshot | null = null;
let displayedSnapshot: TankSnapshot | null = null;
let timelineBuckets: TimelineBucket[] = [];
let scrubbing = false;

const fishMap = new Map<string, FishEntity>();
let fishList: FishEntity[] = [];
const bubbles: Bubble[] = [];
const pellets: FoodPellet[] = [];

let filterMode: FilterMode = 'all';
let searchQuery = '';
let showLabels = true;
let paused = false;
let guestMode = false;
let lightingMode: LightingMode = 'auto';
let selectedId: string | null = null;
let lastStartleAt = 0;
let lastSnapshotReceivedAt = 0;
let reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const pointer = {
  x: -999,
  y: -999,
  vx: 0,
  vy: 0,
  active: false,
};

let longPressTimer: number | null = null;
let feedToastTimer: number | null = null;

function isNight(): boolean {
  if (lightingMode === 'night') return true;
  if (lightingMode === 'day') return false;
  return isNightInHongKong();
}

function resizeCanvas(): void {
  const rect = stage.getBoundingClientRect();
  width = Math.max(300, Math.floor(rect.width));
  height = Math.max(260, Math.floor(rect.height));
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function applySnapshot(snap: TankSnapshot): void {
  displayedSnapshot = snap;
  badgeMode.textContent = snap.source.toUpperCase();
  const stale = snap.stale || (!scrubbing && Date.now() - lastSnapshotReceivedAt > 30_000 && lastSnapshotReceivedAt > 0);
  badgeStale.classList.toggle('hidden', !stale);
  badgeHistory.classList.toggle('hidden', !scrubbing);

  statRunning.textContent = `${snap.totals.containers_running}/${snap.totals.containers_total}`;
  statCpu.textContent = guestMode ? 'hidden' : `${snap.totals.total_cpu_percent.toFixed(0)}%`;
  if (guestMode) {
    statMem.textContent = 'hidden';
  } else if (snap.totals.total_memory_limit_bytes > 0) {
    statMem.textContent = `${formatBytes(snap.totals.total_memory_used_bytes)} / ${formatBytes(snap.totals.total_memory_limit_bytes)}`;
  } else {
    statMem.textContent = `${formatBytes(snap.totals.total_memory_used_bytes)} used`;
  }
  statUnhealthy.textContent = String(snap.totals.unhealthy_count);
  statUpdated.textContent = new Date(snap.timestamp * 1000).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  fishList = syncFishEntities(fishMap, snap.containers, width, height, filterMode, searchQuery, selectedId);

  if (selectedId) {
    const found = snap.containers.find((c) => c.id === selectedId);
    if (found) renderDetailPanel(found, false);
  }
}

function renderDetailPanel(c: ContainerSample, loadSparkline = true): void {
  detailPanel.classList.remove('hidden');
  panelName.textContent = c.nickname ? `${c.nickname} (${c.name})` : c.name;
  panelImage.textContent = c.image;

  const displayStatus = c.appearance?.display_status ?? 'healthy';
  panelStatus.textContent = displayStatus.toUpperCase();
  panelStatus.className = `status-pill status-${displayStatus}`;
  panelUptime.textContent = formatUptime(c.uptime_seconds);
  panelRestarts.textContent = `${c.restart_count} restart${c.restart_count === 1 ? '' : 's'}`;
  btnFavorite.textContent = c.favorite ? '★' : '☆';
  btnFavorite.classList.toggle('fav-active', c.favorite);

  if (document.activeElement !== nicknameInput) {
    nicknameInput.value = c.nickname ?? '';
  }

  if (guestMode) {
    panelCpu.textContent = 'hidden';
    panelMem.textContent = 'hidden';
    panelNet.textContent = 'hidden';
    panelBlk.textContent = 'hidden';
  } else {
    panelCpu.textContent = `${c.cpu_percent.toFixed(1)}%`;
    panelMem.textContent = `${formatBytes(c.memory_used_bytes)} / ${formatBytes(c.memory_limit_bytes)}`;
    panelNet.textContent = `${formatRate(c.network_rx_bytes_per_sec)} / ${formatRate(c.network_tx_bytes_per_sec)}`;
    panelBlk.textContent =
      c.block_read_bytes !== null && c.block_write_bytes !== null
        ? `${formatBytes(c.block_read_bytes)} / ${formatBytes(c.block_write_bytes)}`
        : 'n/a';
  }

  if (loadSparkline) {
    fetch(`/api/history/${encodeURIComponent(c.id)}?window=3600`)
      .then((r) => r.json())
      .then((data: { points: HistoryPoint[] }) => {
        const pts = data.points || [];
        drawSparkline(
          sparkCpu,
          pts.map((p) => p.cpu_percent),
          '#38bdf8',
          'rgba(56, 189, 248, 0.2)',
        );
        drawSparkline(
          sparkMem,
          pts.map((p) => p.memory_used_bytes / (1024 * 1024)),
          '#34d399',
          'rgba(52, 211, 153, 0.2)',
        );
      })
      .catch(() => {
        drawSparkline(sparkCpu, [], '#38bdf8', 'rgba(56, 189, 248, 0.2)');
        drawSparkline(sparkMem, [], '#34d399', 'rgba(52, 211, 153, 0.2)');
      });
  }
}

function hitTestFish(x: number, y: number): FishEntity | null {
  for (let i = fishList.length - 1; i >= 0; i--) {
    const f = fishList[i];
    const r = Math.max(22, f.currentSize * 0.65);
    if (Math.hypot(x - f.x, y - f.y) <= r) return f;
  }
  return null;
}

function dropFood(x: number): void {
  for (let i = 0; i < 8; i++) {
    pellets.push({
      x: Math.max(24, Math.min(width - 24, x + (Math.random() - 0.5) * 90)),
      y: 16 + Math.random() * 14,
      vy: 28 + Math.random() * 22,
      vx: (Math.random() - 0.5) * 18,
      r: 3 + Math.random() * 1.8,
      eaten: false,
      age: 0,
    });
  }
  feedToast.classList.remove('hidden');
  if (feedToastTimer) window.clearTimeout(feedToastTimer);
  feedToastTimer = window.setTimeout(() => feedToast.classList.add('hidden'), 2600);
}

function showTooltip(hit: FishEntity, nx: number, ny: number): void {
  const c = hit.sample;
  const fullName = c.nickname ? `${c.nickname} (${c.name})` : c.name;
  tooltip.classList.remove('hidden');
  tooltip.textContent = guestMode
    ? fullName
    : `${fullName} • ${c.cpu_percent.toFixed(1)}% CPU • ${formatBytes(c.memory_used_bytes)}`;
  const tw = tooltip.offsetWidth || 200;
  const th = tooltip.offsetHeight || 28;
  const maxLeft = Math.max(8, width - tw - 8);
  const left = nx + 14 + tw > width - 8 ? Math.max(8, nx - tw - 12) : Math.min(maxLeft, Math.max(8, nx + 14));
  const top = Math.min(Math.max(8, height - th - 8), Math.max(8, ny - th - 8));
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

// Canvas interactions
canvas.addEventListener('pointermove', (e) => {
  const rect = canvas.getBoundingClientRect();
  const nx = e.clientX - rect.left;
  const ny = e.clientY - rect.top;
  pointer.vx = (nx - pointer.x) * 12;
  pointer.vy = (ny - pointer.y) * 12;
  pointer.x = nx;
  pointer.y = ny;
  pointer.active = true;

  const hit = hitTestFish(nx, ny);
  for (const f of fishList) f.hovered = f === hit;

  if (hit) {
    canvas.style.cursor = 'pointer';
    showTooltip(hit, nx, ny);
  } else {
    canvas.style.cursor = 'crosshair';
    tooltip.classList.add('hidden');
  }
});

canvas.addEventListener('pointerleave', () => {
  pointer.active = false;
  tooltip.classList.add('hidden');
  for (const f of fishList) f.hovered = false;
});

canvas.addEventListener('pointerdown', (e) => {
  const rect = canvas.getBoundingClientRect();
  const nx = e.clientX - rect.left;
  const ny = e.clientY - rect.top;
  if (longPressTimer) window.clearTimeout(longPressTimer);
  longPressTimer = window.setTimeout(() => {
    const hit = hitTestFish(nx, ny);
    if (hit) {
      showTooltip(hit, nx, ny);
    }
  }, 450);
});

canvas.addEventListener('pointerup', () => {
  if (longPressTimer) window.clearTimeout(longPressTimer);
});

canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const nx = e.clientX - rect.left;
  const ny = e.clientY - rect.top;
  const hit = hitTestFish(nx, ny);
  if (hit) {
    selectedId = hit.sample.id;
    for (const f of fishList) f.selected = f === hit;
    renderDetailPanel(hit.sample, true);
  } else if (ny < Math.max(85, height * 0.16)) {
    dropFood(nx);
  } else {
    selectedId = null;
    for (const f of fishList) f.selected = false;
    detailPanel.classList.add('hidden');
  }
});

canvas.addEventListener('dblclick', (e) => {
  const now = performance.now();
  if (now - lastStartleAt < 1200) return; // Throttled
  lastStartleAt = now;
  const rect = canvas.getBoundingClientRect();
  startleNear(fishList, e.clientX - rect.left, e.clientY - rect.top);
});

// Toolbar controls
document.querySelectorAll<HTMLButtonElement>('.chip[data-filter]').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    filterMode = (chip.dataset.filter as FilterMode) || 'all';
    if (displayedSnapshot) applySnapshot(displayedSnapshot);
  });
});

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value;
  if (displayedSnapshot) applySnapshot(displayedSnapshot);
});

btnFeed.addEventListener('click', () => dropFood(width * (0.25 + Math.random() * 0.5)));

btnLabels.addEventListener('click', () => {
  showLabels = !showLabels;
  btnLabels.setAttribute('aria-pressed', String(showLabels));
  btnLabels.classList.toggle('btn-active', showLabels);
});

btnPause.addEventListener('click', () => {
  paused = !paused;
  btnPause.setAttribute('aria-pressed', String(paused));
  btnPause.textContent = paused ? 'Resume' : 'Pause';
  btnPause.classList.toggle('btn-active', paused);
});

btnLighting.addEventListener('click', () => {
  lightingMode = lightingMode === 'auto' ? 'day' : lightingMode === 'day' ? 'night' : 'auto';
  btnLighting.textContent = lightingMode === 'auto' ? 'Auto ☀' : lightingMode === 'day' ? 'Day ☀' : 'Night ☾';
});

btnGuest.addEventListener('click', () => {
  guestMode = !guestMode;
  btnGuest.setAttribute('aria-pressed', String(guestMode));
  btnGuest.classList.toggle('btn-active', guestMode);
  if (displayedSnapshot) applySnapshot(displayedSnapshot);
});

btnSnapshot.addEventListener('click', () => {
  if (!displayedSnapshot) return;
  const sandTop = Math.max(height - 56, height * 0.84);
  renderTank(ctx, {
    width,
    height,
    sandTop,
    time: performance.now() / 1000,
    isNight: isNight(),
    showLabels: true,
    bubbles,
    pellets,
    fishes: fishList,
    snapshotOverlay: {
      totals: displayedSnapshot.totals,
      guestMode,
      label: scrubbing ? 'HISTORY' : 'LIVE',
    },
  });
  const url = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = `vps-aquarium-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.png`;
  a.click();
});

btnClosePanel.addEventListener('click', () => {
  selectedId = null;
  for (const f of fishList) f.selected = false;
  detailPanel.classList.add('hidden');
});

btnFavorite.addEventListener('click', () => {
  if (!selectedId || !displayedSnapshot) return;
  const c = displayedSnapshot.containers.find((x) => x.id === selectedId);
  if (!c) return;
  const nextFav = !c.favorite;
  fetch(`/api/fish/${encodeURIComponent(c.name)}/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ favorite: nextFav }),
  })
    .then(() => {
      c.favorite = nextFav;
      renderDetailPanel(c, false);
    })
    .catch(() => {});
});

btnSaveNickname.addEventListener('click', () => {
  if (!selectedId || !displayedSnapshot) return;
  const c = displayedSnapshot.containers.find((x) => x.id === selectedId);
  if (!c) return;
  const nick = nicknameInput.value.trim() || null;
  fetch(`/api/fish/${encodeURIComponent(c.name)}/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname: nick }),
  })
    .then(() => {
      c.nickname = nick;
      renderDetailPanel(c, false);
    })
    .catch(() => {});
});

// Timeline scrubber
function loadTimeline(): void {
  fetch('/api/timeline?window=86400&bucket=600')
    .then((r) => r.json())
    .then((data: { buckets: TimelineBucket[] }) => {
      timelineBuckets = data.buckets || [];
      timelineScrubber.max = String(Math.max(1, timelineBuckets.length));
      if (!scrubbing) timelineScrubber.value = timelineScrubber.max;
    })
    .catch(() => {});
}

timelineScrubber.addEventListener('input', () => {
  const idx = Number(timelineScrubber.value);
  const max = Number(timelineScrubber.max);
  if (!latestSnapshot || timelineBuckets.length === 0 || idx >= max) {
    exitScrub();
    return;
  }
  scrubbing = true;
  btnBackLive.classList.remove('hidden');
  const bucket = timelineBuckets[Math.min(idx, timelineBuckets.length - 1)];
  const dt = new Date(bucket.timestamp * 1000);
  timelineLabel.textContent = `HIST ${dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  timelineLabel.classList.add('timeline-history');

  const cloned: TankSnapshot = {
    ...latestSnapshot,
    timestamp: bucket.timestamp,
    stale: false,
    containers: latestSnapshot.containers.map((c) => {
      const b = bucket.containers[c.id];
      if (!b) return c;
      const app = c.appearance
        ? {
            ...c.appearance,
            size_px:
              c.appearance.display_status === 'exited'
                ? Math.max(memoryToSizePx(b.memory_used_bytes), EXITED_MIN_SIZE_PX)
                : memoryToSizePx(b.memory_used_bytes),
            speed_factor: cpuToSpeedFactor(b.cpu_percent),
            tail_freq_hz: cpuToTailFreqHz(b.cpu_percent),
          }
        : null;
      return {
        ...c,
        cpu_percent: b.cpu_percent,
        memory_used_bytes: b.memory_used_bytes,
        appearance: app,
      };
    }),
  };
  applySnapshot(cloned);
});

function exitScrub(): void {
  scrubbing = false;
  timelineLabel.textContent = 'LIVE';
  timelineLabel.classList.remove('timeline-history');
  btnBackLive.classList.add('hidden');
  timelineScrubber.value = timelineScrubber.max;
  if (latestSnapshot) applySnapshot(latestSnapshot);
}

btnBackLive.addEventListener('click', exitScrub);

// SSE live stream with fallback fetch
function connectStream(): void {
  fetch('/api/snapshot')
    .then((r) => (r.ok ? r.json() : null))
    .then((snap: TankSnapshot | null) => {
      if (snap) {
        lastSnapshotReceivedAt = Date.now();
        latestSnapshot = snap;
        if (!scrubbing) applySnapshot(snap);
      }
    })
    .catch(() => {});

  const es = new EventSource('/api/stream');
  es.onmessage = (evt) => {
    try {
      const snap = JSON.parse(evt.data) as TankSnapshot;
      lastSnapshotReceivedAt = Date.now();
      latestSnapshot = snap;
      if (!scrubbing) applySnapshot(snap);
    } catch {
      // ignore malformed event
    }
  };
  es.onerror = () => {
    // Browser auto-reconnects EventSource; stale banner appears after 30s
  };
}

// Animation loop
let lastFrame = performance.now();
function loop(now: number): void {
  const dt = (now - lastFrame) / 1000;
  lastFrame = now;
  const sandTop = Math.max(height - 56, height * 0.84);

  if (!paused) {
    stepSimulation(fishList, dt, {
      width,
      height,
      sandTop,
      pointerX: pointer.x,
      pointerY: pointer.y,
      pointerVx: pointer.vx,
      pointerVy: pointer.vy,
      pointerActive: pointer.active,
      isNight: isNight(),
      reducedMotion,
      pellets,
      bubbles,
    });
    pointer.vx *= 0.85;
    pointer.vy *= 0.85;
  }

  renderTank(ctx, {
    width,
    height,
    sandTop,
    time: now / 1000,
    isNight: isNight(),
    showLabels,
    bubbles,
    pellets,
    fishes: fishList,
  });

  // Periodic stale check if feed stops completely
  if (!scrubbing && lastSnapshotReceivedAt > 0 && Date.now() - lastSnapshotReceivedAt > 30_000) {
    badgeStale.classList.remove('hidden');
  }

  window.requestAnimationFrame(loop);
}

window.addEventListener('resize', () => {
  resizeCanvas();
  if (displayedSnapshot) applySnapshot(displayedSnapshot);
});

resizeCanvas();
connectStream();
loadTimeline();
window.setInterval(loadTimeline, 60_000);
btnLabels.classList.add('btn-active');
window.requestAnimationFrame(loop);
