import { EXITED_MIN_SIZE_PX, fallbackAppearance, matchesFilter, resolveDisplayStatus, stableHash } from './mapping';
import type {
  Bubble,
  ContainerSample,
  FilterMode,
  FishEntity,
  FoodPellet,
} from './types';

export interface SimContext {
  width: number;
  height: number;
  sandTop: number;
  pointerX: number;
  pointerY: number;
  pointerVx: number;
  pointerVy: number;
  pointerActive: boolean;
  isNight: boolean;
  reducedMotion: boolean;
  pellets: FoodPellet[];
  bubbles: Bubble[];
}

export function syncFishEntities(
  existing: Map<string, FishEntity>,
  containers: ContainerSample[],
  width: number,
  height: number,
  filter: FilterMode,
  query: string,
  selectedId: string | null,
): FishEntity[] {
  const sandTop = Math.max(height - 56, height * 0.84);
  // Top-20% memory threshold for "Big eaters"
  const sortedMems = containers
    .map((c) => c.memory_used_bytes)
    .filter((m) => m > 0)
    .sort((a, b) => b - a);
  const bigThreshold = sortedMems[Math.max(0, Math.floor(sortedMems.length * 0.2) - 1)] ?? 500_000_000;

  // Assign deterministic stratified home slots so fish spread evenly across left, centre, right, and depth
  const sortedRunning = containers
    .filter((c) => (c.appearance?.display_status ?? resolveDisplayStatus(c.state, c.health)) !== 'exited')
    .sort((a, b) => stableHash(`${a.image}|${a.name}`) - stableHash(`${b.image}|${b.name}`) || a.id.localeCompare(b.id));
  const sortedExited = containers
    .filter((c) => (c.appearance?.display_status ?? resolveDisplayStatus(c.state, c.health)) === 'exited')
    .sort((a, b) => stableHash(`${a.image}|${a.name}`) - stableHash(`${b.image}|${b.name}`) || a.id.localeCompare(b.id));

  const homeSlotMap = new Map<string, { homeX: number; homeY: number; depth: number; dir: 1 | -1 }>();
  const nRun = sortedRunning.length;
  for (let i = 0; i < nRun; i++) {
    const c = sortedRunning[i];
    const h = stableHash(`${c.image}|${c.name}`);
    const jitterX = (((h & 0xff) / 255) - 0.5) * (0.6 / Math.max(nRun, 1));
    const homeX = Math.max(0.06, Math.min(0.94, 0.06 + ((i + 0.5) / Math.max(nRun, 1)) * 0.88 + jitterX));
    // Golden-ratio vertical spread so adjacent horizontal slots occupy varied depths
    const fracY = (i * 0.61803398875 + (((h >>> 8) & 0xff) / 255) * 0.12) % 1;
    const homeY = 0.14 + fracY * 0.62;
    const depth = 0.44 + ((i * 0.38196601125 + (((h >>> 16) & 0xff) / 255) * 0.1) % 1) * 0.52;
    const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
    homeSlotMap.set(c.id, { homeX, homeY, depth, dir });
  }
  const nExit = sortedExited.length;
  for (let i = 0; i < nExit; i++) {
    const c = sortedExited[i];
    const h = stableHash(`${c.image}|${c.name}`);
    const homeX = nExit === 1
      ? 0.14 + ((h & 0xff) / 255) * 0.72
      : 0.09 + ((i + 0.5) / nExit) * 0.82;
    homeSlotMap.set(c.id, { homeX, homeY: 0.9, depth: 0.5, dir: i % 2 === 0 ? 1 : -1 });
  }

  const seen = new Set<string>();
  const list: FishEntity[] = [];

  for (const sample of containers) {
    seen.add(sample.id);
    const appearance = sample.appearance ?? fallbackAppearance(sample);
    const isMatch = matchesFilter(sample, appearance.display_status, filter, query, bigThreshold);
    const effectiveSize =
      appearance.display_status === 'exited'
        ? Math.max(appearance.size_px, EXITED_MIN_SIZE_PX)
        : appearance.size_px;
    const slot = homeSlotMap.get(sample.id) ?? { homeX: 0.5, homeY: 0.45, depth: 0.7, dir: 1 as const };

    let entity = existing.get(sample.id);
    if (!entity) {
      const h = stableHash(`${sample.image}|${sample.name}`);
      const depth = appearance.species === 'whale' ? 0.94 : slot.depth;

      entity = {
        sample,
        appearance,
        x: slot.homeX * Math.max(width, 320),
        y: appearance.display_status === 'exited' ? sandTop + 10 : slot.homeY * Math.max(height, 240),
        homeX: slot.homeX,
        homeY: slot.homeY,
        vx: slot.dir * (12 + appearance.speed_factor * 14),
        vy: 0,
        depth,
        facing: slot.dir,
        tailPhase: (h % 628) / 100,
        wobblePhase: ((h >>> 4) % 628) / 100,
        startleTimer: 0,
        bubbleTimer: Math.random() * 2,
        zzzTimer: Math.random() * 3,
        targetSize: effectiveSize,
        currentSize: effectiveSize,
        matchesFilter: isMatch,
        selected: sample.id === selectedId,
        hovered: false,
      };
      existing.set(sample.id, entity);
    } else {
      entity.sample = sample;
      entity.appearance = appearance;
      entity.homeX = slot.homeX;
      entity.homeY = slot.homeY;
      entity.targetSize = effectiveSize;
      entity.matchesFilter = isMatch;
      entity.selected = sample.id === selectedId;
    }
    list.push(entity);
  }

  for (const id of Array.from(existing.keys())) {
    if (!seen.has(id)) existing.delete(id);
  }

  return list;
}

export function stepSimulation(fishes: FishEntity[], dt: number, sim: SimContext): void {
  const safeDt = Math.min(dt, 0.05);
  const motionScale = sim.reducedMotion ? 0.2 : 1.0;

  // Update pellets
  for (let i = sim.pellets.length - 1; i >= 0; i--) {
    const p = sim.pellets[i];
    p.age += safeDt;
    if (p.y < sim.sandTop + 6) {
      p.y += p.vy * safeDt;
      p.x += p.vx * safeDt + Math.sin(p.age * 4) * 8 * safeDt;
      p.vx *= 0.96;
      if (sim.pointerActive) {
        const dx = p.x - sim.pointerX;
        const dy = p.y - sim.pointerY;
        const d2 = dx * dx + dy * dy;
        if (d2 < 9000) {
          p.x += sim.pointerVx * 0.03;
          p.y += sim.pointerVy * 0.02;
        }
      }
    }
    if (p.eaten || p.age > 16) {
      sim.pellets.splice(i, 1);
    }
  }

  // Update fish
  const activePellets = sim.pellets.filter((p) => !p.eaten);
  for (const f of fishes) {
    // Smoothly interpolate size for timeline scrubbing & metric updates
    f.currentSize += (f.targetSize - f.currentSize) * Math.min(1, safeDt * 4.5);

    const status = f.appearance.display_status;
    if (f.startleTimer > 0) f.startleTimer = Math.max(0, f.startleTimer - safeDt);

    if (status === 'exited') {
      const targetX = Math.max(36, Math.min(sim.width - 36, (f.homeX ?? 0.5) * sim.width));
      f.x += (targetX - f.x) * Math.min(1, safeDt * 3);
      f.y += (sim.sandTop + 10 - f.y) * Math.min(1, safeDt * 5);
      f.vx = 0;
      f.vy = 0;
      continue;
    }

    const isIdle = f.sample.cpu_percent < 2.0;
    f.tailPhase += safeDt * Math.PI * 2 * Math.max(0.25, f.appearance.tail_freq_hz) * motionScale;
    f.wobblePhase += safeDt * (status === 'restarting' ? 7.5 : status === 'unhealthy' ? 2.6 : 1.5);

    // Base cruising speed
    const baseSpeed =
      (12 + f.appearance.speed_factor * 28) *
      motionScale *
      (f.startleTimer > 0 ? 3.1 : 1.0) *
      (sim.isNight && isIdle ? 0.25 : 1.0);

    // Gently steer toward nearest food pellet if healthy and food exists
    if (status === 'healthy' && activePellets.length > 0 && f.startleTimer <= 0) {
      let nearest: FoodPellet | null = null;
      let bestDist = Infinity;
      for (const p of activePellets) {
        const d = Math.hypot(p.x - f.x, p.y - f.y);
        if (d < bestDist) {
          bestDist = d;
          nearest = p;
        }
      }
      if (nearest && bestDist < 420) {
        const nx = (nearest.x - f.x) / Math.max(bestDist, 1);
        const ny = (nearest.y - f.y) / Math.max(bestDist, 1);
        f.vx += nx * 130 * safeDt;
        f.vy += ny * 130 * safeDt;
        if (bestDist < Math.max(18, f.currentSize * 0.55)) {
          nearest.eaten = true;
        }
      }
    } else if (status === 'restarting') {
      // Bouncing up and down energetically
      f.vy += Math.sin(f.wobblePhase) * 240 * safeDt;
    } else if (status === 'unhealthy') {
      // Dizzy slow bob near upper-mid water
      const targetY = sim.height * 0.28 + Math.sin(f.wobblePhase) * 18;
      f.vy += (targetY - f.y) * 1.4 * safeDt;
    } else if (isIdle) {
      // Spread idle fish lazily across their own depth band instead of crowding at the bottom
      const bandRatio = f.homeY ?? 0.52;
      const targetY = Math.min(sim.sandTop - f.currentSize * 0.65 - 20, Math.max(76, bandRatio * sim.height));
      f.vy += (targetY - f.y) * 0.55 * safeDt;
    } else {
      // Gentle vertical wandering around the fish's home depth band
      const bandRatio = f.homeY ?? 0.46;
      const targetY = Math.min(sim.sandTop - f.currentSize * 0.55 - 16, Math.max(66, bandRatio * sim.height));
      f.vy += ((targetY - f.y) * 0.35 + Math.sin(f.wobblePhase * 0.6) * 18) * safeDt;
    }

    // Gentle home-band horizontal roaming so the school stays distributed across the entire tank
    if (f.homeX !== undefined && f.startleTimer <= 0 && activePellets.length === 0) {
      const homePx = f.homeX * sim.width;
      const bandHalf = isIdle ? sim.width * 0.08 : sim.width * 0.13;
      const dxHome = homePx - f.x;
      if (Math.abs(dxHome) > bandHalf) {
        const excess = Math.abs(dxHome) - bandHalf;
        const turnForce = Math.min(excess / 60, 1.0) * Math.max(60, baseSpeed * 2.2);
        f.vx += Math.sign(dxHome) * turnForce * safeDt;
      }
    }

    // Gentle pointer/touch current avoidance
    if (sim.pointerActive) {
      const dx = f.x - sim.pointerX;
      const dy = f.y - sim.pointerY;
      const dist = Math.hypot(dx, dy);
      const avoidRadius = 90 + f.currentSize * 0.6;
      if (dist > 1 && dist < avoidRadius) {
        const push = (1 - dist / avoidRadius) * 180 * motionScale;
        f.vx += (dx / dist) * push * safeDt + sim.pointerVx * 0.08 * safeDt;
        f.vy += (dy / dist) * push * safeDt + sim.pointerVy * 0.08 * safeDt;
      }
    }

    // Pairwise separation (wider vertically/horizontally so labels don't overlap)
    for (const other of fishes) {
      if (other === f || other.appearance.display_status === 'exited') continue;
      const dx = f.x - other.x;
      const dy = f.y - other.y;
      const dist = Math.hypot(dx, dy);
      const minSepX = Math.max(96, (f.currentSize + other.currentSize) * 0.9 + 24);
      const minSepY = Math.max(46, (f.currentSize + other.currentSize) * 0.72 + 22);
      const normDist = Math.hypot(dx / minSepX, dy / minSepY);
      if (dist > 0.5 && normDist < 1.0) {
        const push = (1.0 - normDist) * 165 * safeDt;
        f.vx += (dx / dist) * push;
        f.vy += (dy / dist) * push * 1.15;
      }
    }

    // Keep speed near target cruising speed without biasing zero velocity to the right
    const speed = Math.hypot(f.vx, f.vy);
    const maxSpeed = Math.max(18, baseSpeed * 1.55);
    if (speed > maxSpeed) {
      f.vx = (f.vx / speed) * maxSpeed;
      f.vy = (f.vy / speed) * maxSpeed;
    } else if (speed < baseSpeed * 0.55) {
      const dir = Math.abs(f.vx) > 0.5 ? (f.vx > 0 ? 1 : -1) : f.facing;
      f.vx += dir * baseSpeed * 0.45 * safeDt;
    }

    f.x += f.vx * safeDt;
    f.y += f.vy * safeDt;

    // Gentle vertical damping
    f.vy *= 0.96;

    // Soft tank walls
    const padX = Math.max(30, f.currentSize * 0.95);
    const minY = 58 + f.currentSize * 0.5;
    const maxY = sim.sandTop - f.currentSize * 0.45 - 8;

    if (f.x < padX) {
      f.x = padX;
      f.vx = Math.abs(f.vx) + 12;
    } else if (f.x > sim.width - padX) {
      f.x = sim.width - padX;
      f.vx = -Math.abs(f.vx) - 12;
    }

    if (f.y < minY) {
      f.y = minY;
      f.vy = Math.abs(f.vy) * 0.6;
    } else if (f.y > maxY) {
      f.y = maxY;
      f.vy = -Math.abs(f.vy) * 0.6;
    }

    if (Math.abs(f.vx) > 2) {
      f.facing = f.vx >= 0 ? 1 : -1;
    }

    // Network bubbles (and bright warning bubbles for unhealthy fish)
    f.bubbleTimer -= safeDt * Math.max(0.05, f.appearance.bubble_rate);
    if (f.bubbleTimer <= 0 && sim.bubbles.length < 180) {
      const isUnhealthy = status === 'unhealthy';
      f.bubbleTimer = isUnhealthy ? 0.28 + Math.random() * 0.22 : 0.7 + Math.random() * 1.1;
      const mouthX = f.x + f.facing * (f.currentSize * 0.62);
      const r = isUnhealthy
        ? 4.2 + Math.random() * 3.0
        : 2 + Math.min(5.5, Math.sqrt(f.appearance.bubble_rate) * 2.1);
      sim.bubbles.push({
        x: mouthX,
        y: f.y - 4,
        r,
        vy: isUnhealthy ? -38 - Math.random() * 20 : -26 - Math.random() * 24,
        vx: (Math.random() - 0.5) * 12,
        alpha: isUnhealthy ? 0.95 : 0.65,
        life: 0,
        maxLife: isUnhealthy ? 1.8 + Math.random() * 1.0 : 2.2 + Math.random() * 2.0,
        isWarning: isUnhealthy,
      });
    }

    // Sleepy Zzz bubbles at night for idle healthy fish
    if (sim.isNight && isIdle && status === 'healthy') {
      f.zzzTimer -= safeDt;
      if (f.zzzTimer <= 0 && sim.bubbles.length < 180) {
        f.zzzTimer = 2.6 + Math.random() * 1.6;
        sim.bubbles.push({
          x: f.x + f.facing * 8,
          y: f.y - f.currentSize * 0.5,
          r: 10,
          vy: -16,
          vx: 4,
          alpha: 0.9,
          life: 0,
          maxLife: 2.5,
          isZzz: true,
        });
      }
    }
  }

  // Update bubbles
  for (let i = sim.bubbles.length - 1; i >= 0; i--) {
    const b = sim.bubbles[i];
    b.life += safeDt;
    b.y += b.vy * safeDt;
    b.x += b.vx * safeDt + Math.sin(b.life * 4) * 6 * safeDt;
    if (sim.pointerActive) {
      const dx = b.x - sim.pointerX;
      const dy = b.y - sim.pointerY;
      if (dx * dx + dy * dy < 6400) {
        b.x += sim.pointerVx * 0.04;
      }
    }
    b.alpha = Math.max(0, 1 - b.life / b.maxLife);
    if (b.life >= b.maxLife || b.y < 12) {
      sim.bubbles.splice(i, 1);
    }
  }
}

export function startleNear(fishes: FishEntity[], x: number, y: number): void {
  for (const f of fishes) {
    if (f.appearance.display_status === 'exited') continue;
    const dx = f.x - x;
    const dy = f.y - y;
    const dist = Math.hypot(dx, dy);
    if (dist < 260) {
      f.startleTimer = 1.8;
      const nx = dist > 1 ? dx / dist : Math.random() - 0.5;
      const ny = dist > 1 ? dy / dist : -0.4;
      f.vx = nx * 190;
      f.vy = ny * 110;
    }
  }
}
