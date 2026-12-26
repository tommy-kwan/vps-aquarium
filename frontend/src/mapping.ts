import type { ContainerSample, DisplayStatus, FilterMode, FishAppearance, FishSpecies } from './types';

const PALETTES: ReadonlyArray<readonly [string, string, string]> = [
  ['#ff7b54', '#ffd56f', '#ff5e3a'],
  ['#38bdf8', '#bae6fd', '#0284c7'],
  ['#a78bfa', '#ddd6fe', '#7c3aed'],
  ['#34d399', '#a7f3d0', '#059669'],
  ['#fbbf24', '#fef08a', '#d97706'],
  ['#f472b6', '#fbcfe8', '#db2777'],
  ['#2dd4bf', '#99f6e4', '#0d9488'],
  ['#fb923c', '#fed7aa', '#ea580c'],
  ['#60a5fa', '#dbeafe', '#2563eb'],
  ['#facc15', '#fef9c3', '#ca8a04'],
  ['#c084fc', '#f3e8ff', '#9333ea'],
  ['#4ade80', '#bbf7d0', '#16a34a'],
];

const SPECIES_POOL: readonly FishSpecies[] = ['round', 'puffer', 'clown', 'tang', 'guppy', 'angler'];

export const MIN_SIZE_PX = 14;
export const EXITED_MIN_SIZE_PX = 28;
export const MAX_SIZE_PX = 108;
export const WHALE_THRESHOLD_BYTES = 1_500_000_000;

/** Deterministic FNV-1a 32-bit hash for client-side fallback appearance mapping. */
export function stableHash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function memoryToSizePx(bytes: number): number {
  if (bytes <= 0) return MIN_SIZE_PX;
  const mb = bytes / (1024 * 1024);
  const norm = Math.log2(1 + Math.max(mb, 0)) / Math.log2(1 + 4096);
  const widened = Math.pow(Math.min(Math.max(norm, 0), 1), 1.45);
  const size = MIN_SIZE_PX + (MAX_SIZE_PX - MIN_SIZE_PX) * widened;
  return Math.round(Math.min(size, MAX_SIZE_PX) * 100) / 100;
}

export function cpuToSpeedFactor(cpu: number): number {
  if (cpu <= 0) return 0.15;
  return Math.round(Math.min(3.0, 0.18 + 0.34 * Math.sqrt(Math.min(cpu, 200))) * 100) / 100;
}

export function cpuToTailFreqHz(cpu: number): number {
  if (cpu <= 0) return 0.4;
  return Math.round(Math.min(7.5, 0.6 + 0.52 * Math.sqrt(Math.min(cpu, 200))) * 100) / 100;
}

export function resolveDisplayStatus(state: string, health: string): DisplayStatus {
  if (state === 'exited' || state === 'dead' || state === 'created') return 'exited';
  if (state === 'restarting') return 'restarting';
  if (health === 'unhealthy') return 'unhealthy';
  return 'healthy';
}

export function fallbackAppearance(sample: ContainerSample): FishAppearance {
  const h = stableHash(`${sample.image}|${sample.name}`);
  const display_status = resolveDisplayStatus(sample.state, sample.health);
  const palette = PALETTES[h % PALETTES.length];
  const species: FishSpecies =
    sample.memory_used_bytes >= WHALE_THRESHOLD_BYTES && display_status !== 'exited'
      ? 'whale'
      : SPECIES_POOL[(h >>> 8) % SPECIES_POOL.length];

  if (display_status === 'exited') {
    return {
      species,
      primary_color: '#64748b',
      secondary_color: '#94a3b8',
      fin_color: '#475569',
      stripe_count: (h >>> 16) % 4,
      size_px: Math.max(memoryToSizePx(sample.memory_used_bytes), EXITED_MIN_SIZE_PX),
      speed_factor: 0,
      tail_freq_hz: 0,
      bubble_rate: 0,
      display_status,
    };
  }

  return {
    species,
    primary_color: palette[0],
    secondary_color: palette[1],
    fin_color: palette[2],
    stripe_count: (h >>> 16) % 4,
    size_px: memoryToSizePx(sample.memory_used_bytes),
    speed_factor: cpuToSpeedFactor(sample.cpu_percent),
    tail_freq_hz: cpuToTailFreqHz(sample.cpu_percent),
    bubble_rate: 0.3,
    display_status,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatRate(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
}

export function formatUptime(seconds: number): string {
  if (seconds <= 0) return 'stopped';
  if (seconds < 60) return `up ${seconds}s`;
  if (seconds < 3600) return `up ${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `up ${Math.floor(seconds / 3600)}h`;
  return `up ${Math.floor(seconds / 86400)}d`;
}

export function truncateLabel(text: string, maxLen = 16): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

export function matchesFilter(
  sample: ContainerSample,
  displayStatus: DisplayStatus,
  filter: FilterMode,
  query: string,
  bigThresholdBytes: number,
): boolean {
  const q = query.trim().toLowerCase();
  if (q) {
    const hay = `${sample.name} ${sample.nickname ?? ''} ${sample.image}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  switch (filter) {
    case 'healthy':
      return displayStatus === 'healthy';
    case 'unhealthy':
      return displayStatus === 'unhealthy' || displayStatus === 'restarting';
    case 'exited':
      return displayStatus === 'exited';
    case 'big':
      return sample.memory_used_bytes >= bigThresholdBytes && sample.memory_used_bytes > 0;
    case 'all':
    default:
      return true;
  }
}

export function isNightInHongKong(date: Date = new Date()): boolean {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Hong_Kong',
    hour: 'numeric',
    hour12: false,
  });
  const hour = Number(fmt.format(date));
  return hour >= 19 || hour < 7;
}
