export type ContainerHealth = 'healthy' | 'unhealthy' | 'starting' | 'none';
export type ContainerState = 'running' | 'exited' | 'restarting' | 'paused' | 'created' | 'dead';
export type DisplayStatus = 'healthy' | 'unhealthy' | 'exited' | 'restarting';
export type FishSpecies = 'round' | 'puffer' | 'clown' | 'whale' | 'angler' | 'tang' | 'guppy';
export type FilterMode = 'all' | 'healthy' | 'unhealthy' | 'exited' | 'big';
export type LightingMode = 'auto' | 'day' | 'night';

export interface FishAppearance {
  species: FishSpecies;
  primary_color: string;
  secondary_color: string;
  fin_color: string;
  stripe_count: number;
  size_px: number;
  speed_factor: number;
  tail_freq_hz: number;
  bubble_rate: number;
  display_status: DisplayStatus;
}

export interface ContainerSample {
  id: string;
  name: string;
  image: string;
  state: ContainerState;
  health: ContainerHealth;
  status_text: string;
  cpu_percent: number;
  memory_used_bytes: number;
  memory_limit_bytes: number;
  network_rx_bytes_per_sec: number;
  network_tx_bytes_per_sec: number;
  block_read_bytes: number | null;
  block_write_bytes: number | null;
  restart_count: number;
  uptime_seconds: number;
  nickname: string | null;
  favorite: boolean;
  appearance: FishAppearance | null;
}

export interface TankTotals {
  containers_running: number;
  containers_total: number;
  total_cpu_percent: number;
  total_memory_used_bytes: number;
  total_memory_limit_bytes: number;
  unhealthy_count: number;
  restarting_count: number;
  exited_count: number;
}

export interface TankSnapshot {
  timestamp: number;
  source: 'mock' | 'proxy' | 'push';
  stale: boolean;
  totals: TankTotals;
  containers: ContainerSample[];
}

export interface HistoryPoint {
  timestamp: number;
  cpu_percent: number;
  memory_used_bytes: number;
}

export interface TimelineBucket {
  timestamp: number;
  containers: Record<string, { name: string; cpu_percent: number; memory_used_bytes: number }>;
}

export interface FishEntity {
  sample: ContainerSample;
  appearance: FishAppearance;
  x: number;
  y: number;
  vx: number;
  vy: number;
  depth: number; // 0.35 (back) .. 1.0 (front)
  facing: 1 | -1;
  tailPhase: number;
  wobblePhase: number;
  startleTimer: number;
  bubbleTimer: number;
  zzzTimer: number;
  targetSize: number;
  currentSize: number;
  matchesFilter: boolean;
  selected: boolean;
  hovered: boolean;
  homeX?: number;
  homeY?: number;
}

export interface Bubble {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  alpha: number;
  life: number;
  maxLife: number;
  isZzz?: boolean;
  isWarning?: boolean;
}

export interface FoodPellet {
  x: number;
  y: number;
  vy: number;
  vx: number;
  r: number;
  eaten: boolean;
  age: number;
}
