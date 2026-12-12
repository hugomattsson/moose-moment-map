import { describe, it, expect } from 'vitest';
import { isVisibleReport, SIX_HOURS_MS } from '@/lib/reports';
describe('Public sighting visibility', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');
  it('shows active reports within the last six hours', () => { expect(isVisibleReport({ status: 'active', created_at: new Date(now - SIX_HOURS_MS + 1).toISOString() }, now)).toBe(true); });
  it('hides reports six hours old or older', () => { expect(isVisibleReport({ status: 'active', created_at: new Date(now - SIX_HOURS_MS).toISOString() }, now)).toBe(false); });
  it('hides inactive reports even when recent', () => { expect(isVisibleReport({ status: 'inactive', created_at: new Date(now - 1000).toISOString() }, now)).toBe(false); });
  it('hides future-dated reports', () => { expect(isVisibleReport({ status: 'active', created_at: new Date(now + 1000).toISOString() }, now)).toBe(false); });
});
