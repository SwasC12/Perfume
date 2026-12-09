/** Every screen in the app, in sidebar order. Routes live in app.routes.ts. */
export interface NavItem {
  path: string;
  label: string;
  icon: string;
  group: 'sell' | 'catalogue' | 'customers' | 'business' | 'personal';
  admin: boolean;
}

export const NAV: NavItem[] = [
  { path: 'dashboard', label: 'Dashboard', icon: 'home', group: 'sell', admin: true },
  { path: 'pos', label: 'Point of sale', icon: 'wallet', group: 'sell', admin: true },
  { path: 'quotes', label: 'Quotes', icon: 'edit', group: 'sell', admin: true },
  { path: 'orders', label: 'Orders', icon: 'receipt', group: 'sell', admin: true },
  { path: 'scan', label: 'Scanner', icon: 'qr', group: 'sell', admin: true },
  { path: 'display', label: 'Customer display', icon: 'eye', group: 'sell', admin: true },

  { path: 'products', label: 'Products', icon: 'package', group: 'catalogue', admin: true },
  { path: 'promotions', label: 'Promotions', icon: 'percent', group: 'catalogue', admin: true },
  { path: 'reviews', label: 'Reviews', icon: 'star', group: 'catalogue', admin: true },

  { path: 'customers', label: 'Customers', icon: 'users', group: 'customers', admin: true },
  { path: 'referrals', label: 'Referrals', icon: 'share', group: 'customers', admin: true },

  { path: 'budget', label: 'Budget', icon: 'chart', group: 'business', admin: true },
  { path: 'storefront', label: 'Storefront', icon: 'store', group: 'business', admin: true },
  { path: 'emails', label: 'Emails', icon: 'cloud', group: 'business', admin: true },
  { path: 'settings', label: 'Settings', icon: 'settings', group: 'business', admin: true },

  { path: 'oils', label: 'My oils', icon: 'droplet', group: 'personal', admin: false },
  { path: 'wishlist', label: 'Wishlist', icon: 'star', group: 'personal', admin: false },
  { path: 'rumi', label: 'Buy from Rumi', icon: 'bag', group: 'personal', admin: false },
];

/** Sidebar groups. `collapsible` groups start closed (open/closed is remembered per device). */
export const NAV_GROUPS: { key: NavItem['group']; label: string; collapsible?: boolean }[] = [
  { key: 'sell', label: 'Sell' },
  { key: 'catalogue', label: 'Catalogue' },
  { key: 'customers', label: 'Customers' },
  { key: 'business', label: 'Business' },
  { key: 'personal', label: 'Personal', collapsible: true },
];

/** Title shown in the phone top bar for a URL. */
export function titleFor(url: string): string {
  const seg = url.split('?')[0].split('#')[0].split('/').filter(Boolean);
  if (!seg.length) return 'Kaua Tracker';
  if (seg[0] === 'orders' && seg[1]) return 'Order';
  if (seg[0] === 'products' && seg[1]) return seg[1] === 'new' ? 'New product' : 'Edit product';
  if (seg[0] === 'promotions' && seg[1]) {
    if (seg[1] === 'new') return 'New promotion';
    if (seg[1] === 'classic') return 'Classic codes';
    return seg[2] === 'redemptions' ? 'Redemptions' : 'Edit promotion';
  }
  if (seg[0] === 'quotes' && seg[1]) return seg[1] === 'new' ? 'New quote' : seg[2] === 'edit' ? 'Edit quote' : 'Quote';
  if (seg[0] === 'login') return 'Sign in';
  if (seg[0] === 'sync') return 'Sync devices';
  if (seg[0] === 'images') return 'Placeholder images';
  return NAV.find((n) => n.path === seg[0])?.label ?? 'Kaua Tracker';
}
