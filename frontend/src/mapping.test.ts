import { describe, expect, it } from 'vitest';
import {
  cpuToSpeedFactor,
  EXITED_MIN_SIZE_PX,
  fallbackAppearance,
  formatBytes,
  formatUptime,
  memoryToSizePx,
  resolveDisplayStatus,
  stableHash,
  truncateLabel,
} from './mapping';

describe('frontend mapping helpers', () => {
  it('maps memory on a log scale so 3 GB is unmistakably larger than 128 MB', () => {
    const small = memoryToSizePx(128 * 1024 * 1024);
    const whale = memoryToSizePx(3 * 1024 * 1024 * 1024);
    expect(whale).toBeGreaterThan(small * 1.7);
    expect(whale).toBeLessThanOrEqual(108);
    expect(memoryToSizePx(0)).toBe(14);
  });

  it('maps CPU percent monotonically to swim speed', () => {
    expect(cpuToSpeedFactor(0)).toBe(0.15);
    expect(cpuToSpeedFactor(50)).toBeGreaterThan(cpuToSpeedFactor(5));
    expect(cpuToSpeedFactor(1000)).toBeLessThanOrEqual(3.0);
  });

  it('produces a stable deterministic hash', () => {
    expect(stableHash('postgres:16|postgres-main')).toBe(stableHash('postgres:16|postgres-main'));
    expect(stableHash('postgres:16|a')).not.toBe(stableHash('postgres:16|b'));
  });

  it('resolves display status correctly', () => {
    expect(resolveDisplayStatus('exited', 'none')).toBe('exited');
    expect(resolveDisplayStatus('restarting', 'starting')).toBe('restarting');
    expect(resolveDisplayStatus('running', 'unhealthy')).toBe('unhealthy');
    expect(resolveDisplayStatus('running', 'healthy')).toBe('healthy');
  });

  it('keeps exited fallback fish clearly visible with zero speed', () => {
    const app = fallbackAppearance({
      id: 'x1',
      name: 'old-exited-worker',
      image: 'python:3.12',
      state: 'exited',
      health: 'none',
      status_text: 'Exited (0)',
      cpu_percent: 0,
      memory_used_bytes: 0,
      memory_limit_bytes: 0,
      network_rx_bytes_per_sec: 0,
      network_tx_bytes_per_sec: 0,
      block_read_bytes: null,
      block_write_bytes: null,
      restart_count: 0,
      uptime_seconds: 0,
      nickname: null,
      favorite: false,
      appearance: null,
    });
    expect(app.display_status).toBe('exited');
    expect(app.size_px).toBeGreaterThanOrEqual(EXITED_MIN_SIZE_PX);
    expect(app.speed_factor).toBe(0);
    expect(app.tail_freq_hz).toBe(0);
  });

  it('formats bytes, uptime, and truncated labels cleanly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(256 * 1024 * 1024)).toBe('256 MB');
    expect(formatBytes(3 * 1024 * 1024 * 1024)).toBe('3.00 GB');
    expect(formatUptime(0)).toBe('stopped');
    expect(formatUptime(86400 * 12)).toBe('up 12d');
    expect(truncateLabel('very-long-container-name', 16)).toBe('very-long-conta…');
  });
});
