import { formatBytes, truncateLabel } from './mapping';
import type { Bubble, FishEntity, FoodPellet, TankTotals } from './types';

export interface RenderOptions {
  width: number;
  height: number;
  sandTop: number;
  time: number;
  isNight: boolean;
  showLabels: boolean;
  bubbles: Bubble[];
  pellets: FoodPellet[];
  fishes: FishEntity[];
  snapshotOverlay?: {
    totals: TankTotals;
    guestMode: boolean;
    label: string;
  };
}

export function renderTank(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
  const { width, height, sandTop, time, isNight } = opts;

  // Water gradient
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  if (isNight) {
    grad.addColorStop(0, '#071c30');
    grad.addColorStop(0.55, '#0a2540');
    grad.addColorStop(1, '#061526');
  } else {
    grad.addColorStop(0, '#0ea5e9');
    grad.addColorStop(0.22, '#0284c7');
    grad.addColorStop(0.75, '#075985');
    grad.addColorStop(1, '#0c4a6e');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle caustic light rays from surface
  ctx.save();
  const rayCount = 6;
  for (let i = 0; i < rayCount; i++) {
    const rx = ((i + 0.5) / rayCount) * width + Math.sin(time * 0.25 + i * 1.3) * 35;
    const rw = 48 + (i % 3) * 28;
    const rg = ctx.createLinearGradient(rx, 0, rx + 40, height * 0.72);
    const alpha = isNight ? 0.035 : 0.11;
    rg.addColorStop(0, `rgba(224, 242, 254, ${alpha})`);
    rg.addColorStop(1, 'rgba(224, 242, 254, 0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.moveTo(rx - rw * 0.4, 0);
    ctx.lineTo(rx + rw * 0.4, 0);
    ctx.lineTo(rx + rw * 1.6, height * 0.78);
    ctx.lineTo(rx - rw * 0.6, height * 0.78);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Gentle water surface shimmer
  ctx.save();
  ctx.strokeStyle = isNight ? 'rgba(148, 163, 184, 0.25)' : 'rgba(224, 242, 254, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 0; x <= width; x += 24) {
    const y = 8 + Math.sin(x * 0.02 + time * 1.4) * 3;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();

  // Back seaweed
  drawSeaweed(ctx, width, sandTop, time, isNight);

  // Sandy bottom
  const sandGrad = ctx.createLinearGradient(0, sandTop - 12, 0, height);
  if (isNight) {
    sandGrad.addColorStop(0, '#5a4d34');
    sandGrad.addColorStop(1, '#342c1d');
  } else {
    sandGrad.addColorStop(0, '#fde68a');
    sandGrad.addColorStop(0.35, '#eab308');
    sandGrad.addColorStop(1, '#a16207');
  }
  ctx.fillStyle = sandGrad;
  ctx.beginPath();
  ctx.moveTo(0, sandTop + 6);
  for (let x = 0; x <= width; x += 40) {
    ctx.lineTo(x, sandTop + Math.sin(x * 0.015) * 6);
  }
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();

  // Decorative pebbles
  ctx.fillStyle = isNight ? 'rgba(30, 41, 59, 0.7)' : 'rgba(120, 90, 50, 0.35)';
  for (let i = 0; i < 12; i++) {
    const px = ((i * 137) % Math.max(width, 100));
    const py = sandTop + 14 + (i % 3) * 8;
    ctx.beginPath();
    ctx.ellipse(px, py, 9 + (i % 4) * 3, 5 + (i % 2) * 2, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Pellets
  for (const p of opts.pellets) {
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.arc(p.x - 1, p.y - 1, p.r * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sort fish by depth so whale & selected fish swim in front
  const sorted = [...opts.fishes].sort((a, b) => {
    if (a.selected !== b.selected) return a.selected ? 1 : -1;
    if (a.appearance.display_status === 'exited' && b.appearance.display_status !== 'exited') return -1;
    if (b.appearance.display_status === 'exited' && a.appearance.display_status !== 'exited') return 1;
    return a.depth - b.depth;
  });

  // Draw fish bodies first
  for (const f of sorted) {
    drawFish(ctx, f, time, isNight);
  }

  // Dedicated label pass with priority ordering and overlap culling
  drawLabels(ctx, sorted, width, height, opts.showLabels);

  // Bubbles & Zzz
  for (const b of opts.bubbles) {
    ctx.save();
    ctx.globalAlpha = b.alpha;
    if (b.isZzz) {
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.fillStyle = '#e0f2fe';
      ctx.fillText('Zzz', b.x, b.y);
    } else if (b.isWarning) {
      ctx.strokeStyle = '#fde047';
      ctx.fillStyle = 'rgba(239, 68, 68, 0.78)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.85)';
      ctx.fillStyle = 'rgba(224, 242, 254, 0.22)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // Optional overlay for PNG snapshot export
  if (opts.snapshotOverlay) {
    const { totals, guestMode, label } = opts.snapshotOverlay;
    ctx.save();
    ctx.fillStyle = 'rgba(2, 18, 35, 0.72)';
    ctx.fillRect(14, 14, 340, 56);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
    ctx.strokeRect(14, 14, 340, 56);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.fillText(`VPS Aquarium — ${label}`, 26, 36);
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillStyle = '#bae6fd';
    const summary = guestMode
      ? `${totals.containers_running}/${totals.containers_total} running • ${totals.unhealthy_count} unhealthy`
      : `${totals.containers_running}/${totals.containers_total} running • CPU ${totals.total_cpu_percent.toFixed(0)}% • Mem ${formatBytes(totals.total_memory_used_bytes)}`;
    ctx.fillText(summary, 26, 56);
    ctx.restore();
  }
}

function drawSeaweed(
  ctx: CanvasRenderingContext2D,
  width: number,
  sandTop: number,
  time: number,
  isNight: boolean,
): void {
  const stalks = [0.06, 0.14, 0.31, 0.58, 0.77, 0.91];
  ctx.save();
  for (let i = 0; i < stalks.length; i++) {
    const baseX = stalks[i] * width;
    const h = 65 + (i % 3) * 32;
    const sway = Math.sin(time * 0.9 + i * 1.4) * 14;
    ctx.strokeStyle = isNight ? 'rgba(22, 101, 52, 0.55)' : 'rgba(21, 128, 61, 0.6)';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(baseX, sandTop + 12);
    ctx.quadraticCurveTo(baseX + sway * 0.6, sandTop - h * 0.5, baseX + sway, sandTop - h);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFish(
  ctx: CanvasRenderingContext2D,
  f: FishEntity,
  time: number,
  isNight: boolean,
): void {
  const { appearance, sample } = f;
  const r = f.currentSize * 0.5;
  const status = appearance.display_status;
  const isBusy = sample.cpu_percent >= 10;

  ctx.save();
  ctx.translate(f.x, f.y);

  // Fade non-matching fish to silhouettes
  if (!f.matchesFilter) {
    ctx.globalAlpha = 0.16;
  } else if (isNight && !isBusy && !f.selected && status !== 'unhealthy') {
    ctx.globalAlpha = 0.62;
  }

  // Pulsing warning halo for unhealthy fish so they stand out immediately
  if (status === 'unhealthy' && f.matchesFilter) {
    const pulse = 0.55 + 0.45 * Math.sin(time * 6.5);
    ctx.save();
    ctx.strokeStyle = `rgba(239, 68, 68, ${pulse})`;
    ctx.fillStyle = `rgba(239, 68, 68, ${pulse * 0.16})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.55 + pulse * 6, r * 1.25 + pulse * 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Highlight ring for selected / hovered fish
  if (f.selected || f.hovered) {
    ctx.save();
    ctx.strokeStyle = f.selected ? '#fde047' : 'rgba(248, 250, 252, 0.7)';
    ctx.lineWidth = f.selected ? 3 : 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.48, r * 1.15, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Orientation & status pose
  ctx.save();
  if (status === 'unhealthy') {
    // Upside-down and gently dizzy
    ctx.scale(f.facing, -1);
    ctx.rotate(Math.sin(f.wobblePhase * 1.6) * 0.12);
  } else {
    ctx.scale(f.facing, 1);
  }

  const tailWag = status === 'exited' ? 0 : Math.sin(f.tailPhase) * (r * 0.32);

  // Tail fin
  ctx.fillStyle = appearance.fin_color;
  ctx.beginPath();
  if (appearance.species === 'whale') {
    ctx.moveTo(-r * 1.05, 0);
    ctx.lineTo(-r * 1.62, -r * 0.48 + tailWag * 0.5);
    ctx.lineTo(-r * 1.42, tailWag * 0.3);
    ctx.lineTo(-r * 1.62, r * 0.48 + tailWag * 0.5);
  } else {
    ctx.moveTo(-r * 0.9, 0);
    ctx.lineTo(-r * 1.45, -r * 0.52 + tailWag);
    ctx.lineTo(-r * 1.45, r * 0.52 + tailWag);
  }
  ctx.closePath();
  ctx.fill();

  // Top dorsal fin
  ctx.fillStyle = appearance.fin_color;
  ctx.beginPath();
  ctx.moveTo(-r * 0.3, -r * 0.7);
  ctx.quadraticCurveTo(0, -r * 1.15, r * 0.35, -r * 0.65);
  ctx.closePath();
  ctx.fill();

  // Body
  const bodyRx = appearance.species === 'whale' ? r * 1.25 : appearance.species === 'puffer' ? r * 1.05 : r * 1.12;
  const bodyRy = appearance.species === 'whale' ? r * 0.8 : appearance.species === 'puffer' ? r * 0.95 : r * 0.82;

  ctx.fillStyle = appearance.primary_color;
  ctx.beginPath();
  ctx.ellipse(0, 0, bodyRx, bodyRy, 0, 0, Math.PI * 2);
  ctx.fill();
  if (status === 'exited') {
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Belly / secondary highlight
  ctx.fillStyle = appearance.secondary_color;
  ctx.globalAlpha *= 0.7;
  ctx.beginPath();
  ctx.ellipse(r * 0.1, bodyRy * 0.35, bodyRx * 0.72, bodyRy * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = f.matchesFilter ? (isNight && !isBusy && !f.selected && status !== 'unhealthy' ? 0.62 : 1) : 0.16;

  // Stripes for clown/tang variety
  if (appearance.stripe_count > 0 && status !== 'exited') {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    for (let i = 0; i < appearance.stripe_count; i++) {
      const sx = -bodyRx * 0.45 + i * (bodyRx * 0.38);
      ctx.beginPath();
      ctx.ellipse(sx, 0, r * 0.12, bodyRy * 0.72, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Cute eye
  const eyeX = bodyRx * 0.48;
  const eyeY = -bodyRy * 0.22;
  const eyeR = Math.max(3, r * 0.16);
  if (status === 'exited') {
    // X eye for exited containers
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(eyeX - eyeR * 0.7, eyeY - eyeR * 0.7);
    ctx.lineTo(eyeX + eyeR * 0.7, eyeY + eyeR * 0.7);
    ctx.moveTo(eyeX + eyeR * 0.7, eyeY - eyeR * 0.7);
    ctx.lineTo(eyeX - eyeR * 0.7, eyeY + eyeR * 0.7);
    ctx.stroke();
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(eyeX, eyeY, eyeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(eyeX + eyeR * 0.2, eyeY, eyeR * 0.52, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // Status badges
  if (status === 'unhealthy') {
    const pulse = 0.85 + 0.15 * Math.sin(time * 6);
    ctx.save();
    ctx.fillStyle = `rgba(239, 68, 68, ${pulse})`;
    ctx.beginPath();
    ctx.arc(0, -r * 1.15, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('!', 0, -r * 1.14);
    ctx.restore();
  } else if (status === 'restarting') {
    ctx.save();
    const badge = `↻${sample.restart_count}`;
    ctx.font = 'bold 10px system-ui, sans-serif';
    const bw = Math.max(24, ctx.measureText(badge).width + 10);
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.roundRect(-bw / 2, -r * 1.38, bw, 16, 8);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badge, 0, -r * 1.38 + 8.5);
    ctx.restore();
  }

  ctx.restore();
}

interface LabelBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function labelPriority(f: FishEntity): number {
  if (f.selected) return 1000;
  if (f.hovered) return 900;
  const status = f.appearance.display_status;
  if (status === 'unhealthy') return 700;
  if (status === 'restarting') return 600;
  if (f.sample.favorite) return 500;
  if (status === 'exited') return 400;
  return 100 + Math.min(200, f.currentSize * 2);
}

function drawLabels(
  ctx: CanvasRenderingContext2D,
  fishes: FishEntity[],
  width: number,
  height: number,
  showLabels: boolean,
): void {
  const candidates = fishes
    .filter((f) => f.selected || f.hovered || (showLabels && f.matchesFilter))
    .sort((a, b) => {
      const pa = labelPriority(a);
      const pb = labelPriority(b);
      if (pa !== pb) return pb - pa;
      return a.sample.name.localeCompare(b.sample.name);
    });

  if (candidates.length === 0) return;

  const placed: LabelBox[] = [];
  const padX = 4;
  const padY = 2;

  ctx.save();
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const f of candidates) {
    const { sample } = f;
    const isFocused = f.selected || f.hovered;
    const baseName =
      isFocused && sample.nickname
        ? `${sample.nickname} (${sample.name})`
        : sample.nickname || sample.name;
    const displayName = sample.favorite ? `★ ${baseName}` : baseName;
    const text = isFocused ? displayName : truncateLabel(displayName, 22);

    const tw = ctx.measureText(text).width;
    const boxW = tw + 10;
    const boxH = 15;
    const r = f.currentSize * 0.5;

    let cx = f.x;
    cx = Math.max(4 + boxW / 2, Math.min(width - 4 - boxW / 2, cx));
    let cy = f.y + r * 0.92 + 11;
    cy = Math.max(4 + boxH / 2, Math.min(height - 3 - boxH / 2, cy));

    const box: LabelBox = {
      x1: cx - boxW / 2 - padX,
      y1: cy - boxH / 2 - padY,
      x2: cx + boxW / 2 + padX,
      y2: cy + boxH / 2 + padY,
    };

    if (!isFocused) {
      let overlaps = false;
      for (const p of placed) {
        if (box.x1 < p.x2 && box.x2 > p.x1 && box.y1 < p.y2 && box.y2 > p.y1) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
    }

    placed.push(box);

    ctx.fillStyle = isFocused ? 'rgba(2, 18, 35, 0.92)' : 'rgba(2, 18, 35, 0.64)';
    ctx.beginPath();
    ctx.roundRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH, 6);
    ctx.fill();
    if (isFocused) {
      ctx.strokeStyle = f.selected ? '#fde047' : 'rgba(248, 250, 252, 0.75)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = sample.favorite ? '#fde047' : '#f1f5f9';
    ctx.fillText(text, cx, cy + 0.5);
  }

  ctx.restore();
}
