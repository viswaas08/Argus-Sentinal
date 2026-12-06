import { describe, it, expect } from 'vitest';
import { installHostService, invokeHostIpc } from '../services/tauriBridge';

describe('Tauri Bridge Browser Fallback Honesty', () => {
  it('never returns fake ok:true when running outside Tauri desktop runtime', async () => {
    const res = await invokeHostIpc('get_service_status');
    expect(res.ok).toBe(false);
    expect(String(res.error)).toContain('UNAVAILABLE');

    await expect(installHostService()).rejects.toThrow('UNAVAILABLE');
  });
});
