import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { authenticateAgent, parseAgentApiKeys } from '../src/auth';

describe('authenticateAgent', () => {
  const originalEnv = process.env['AGENT_API_KEYS'];

  beforeEach(() => {
    process.env['AGENT_API_KEYS'] = 'willson-pc:abc123def456,home-server:xyz789';
  });

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env['AGENT_API_KEYS'];
    } else {
      process.env['AGENT_API_KEYS'] = originalEnv;
    }
  });

  it('returns machineLabel for a valid key', () => {
    const result = authenticateAgent('Bearer abc123def456');
    expect(result).toBe('willson-pc');
  });

  it('returns correct machineLabel for second key', () => {
    const result = authenticateAgent('Bearer xyz789');
    expect(result).toBe('home-server');
  });

  it('returns null for an invalid key', () => {
    const result = authenticateAgent('Bearer invalid-key-9999');
    expect(result).toBeNull();
  });

  it('returns null for missing authHeader (undefined)', () => {
    const result = authenticateAgent(undefined);
    expect(result).toBeNull();
  });

  it('returns null for empty string authHeader', () => {
    const result = authenticateAgent('');
    expect(result).toBeNull();
  });

  it('returns null when Bearer prefix is missing', () => {
    const result = authenticateAgent('abc123def456');
    expect(result).toBeNull();
  });
});

describe('parseAgentApiKeys', () => {
  it('parses multiple key entries correctly', () => {
    const map = parseAgentApiKeys('machine1:key1,machine2:key2,machine3:key3');
    expect(map.get('key1')).toBe('machine1');
    expect(map.get('key2')).toBe('machine2');
    expect(map.get('key3')).toBe('machine3');
    expect(map.size).toBe(3);
  });

  it('returns empty map for undefined input', () => {
    const map = parseAgentApiKeys(undefined);
    expect(map.size).toBe(0);
  });

  it('returns empty map for empty string', () => {
    const map = parseAgentApiKeys('');
    expect(map.size).toBe(0);
  });

  it('handles keys with colons in the value (only first colon is delimiter)', () => {
    const map = parseAgentApiKeys('machine1:key:with:colons');
    expect(map.get('key:with:colons')).toBe('machine1');
  });

  it('skips malformed entries without colon', () => {
    const map = parseAgentApiKeys('validlabel:validkey,malformedentry,another:goodkey');
    expect(map.get('validkey')).toBe('validlabel');
    expect(map.get('goodkey')).toBe('another');
    expect(map.size).toBe(2);
  });
});
