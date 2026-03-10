/**
 * Machine label color assignment utility.
 * Deterministic hash-based color assignment for machine labels.
 * 'vps' always maps to index 0 (blue).
 */

const MACHINE_COLORS = [
  '#3B82F6', // blue     — index 0, reserved for vps
  '#10B981', // emerald
  '#F59E0B', // amber
  '#EF4444', // red
  '#8B5CF6', // violet
  '#EC4899', // pink
  '#06B6D4', // cyan
  '#84CC16', // lime
];

export function getMachineColor(machineLabel: string): string {
  if (machineLabel === 'vps') return MACHINE_COLORS[0];

  let hash = 0;
  for (let i = 0; i < machineLabel.length; i++) {
    hash = (hash * 31 + machineLabel.charCodeAt(i)) & 0xFFFFFFFF;
  }
  return MACHINE_COLORS[1 + (Math.abs(hash) % (MACHINE_COLORS.length - 1))];
}
