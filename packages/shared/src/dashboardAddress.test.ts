import { describe, expect, it } from 'vitest';
import { dashboardAddressFrom, publicAddress } from './dashboardAddress';

describe('dashboard address', () => {
  it('keeps web addresses, adding https:// when missing', () => {
    expect(publicAddress('https://dash.example.com/')).toBe('https://dash.example.com');
    expect(publicAddress(' dash.example.com ')).toBe('https://dash.example.com');
    expect(publicAddress('ring-builder-dashboard-ab12.onrender.com')).toBe('https://ring-builder-dashboard-ab12.onrender.com');
    expect(publicAddress('http://localhost:3100')).toBe('http://localhost:3100');
    expect(publicAddress('https://shop.example.com/admin/')).toBe('https://shop.example.com/admin');
  });

  it('refuses an internal name, which only the host’s own machines can reach', () => {
    expect(publicAddress('ring-builder-dashboard-ab12')).toBeNull();
    expect(publicAddress('ring-builder-dashboard-ab12:10000')).toBeNull();
    expect(publicAddress('')).toBeNull();
    expect(publicAddress(undefined)).toBeNull();
    expect(publicAddress('javascript://dash.example.com')).toBeNull();
  });

  it('prefers the dashboard’s own setting, then the address its host gives it', () => {
    expect(dashboardAddressFrom({ DASHBOARD_URL: 'https://admin.my-shop.com', RENDER_EXTERNAL_HOSTNAME: 'x.onrender.com' })).toBe('https://admin.my-shop.com');
    expect(dashboardAddressFrom({ DASHBOARD_URL: '', RENDER_EXTERNAL_HOSTNAME: 'ring-builder-dashboard-ab12.onrender.com' })).toBe(
      'https://ring-builder-dashboard-ab12.onrender.com',
    );
    expect(dashboardAddressFrom({ RENDER_EXTERNAL_URL: 'https://d.onrender.com' })).toBe('https://d.onrender.com');
    expect(dashboardAddressFrom({})).toBeNull();
  });
});
