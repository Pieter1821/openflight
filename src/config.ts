/** The one place that says where world data comes from. Point these at your own bucket to self-host. */
export const TERRAIN = {
  heightUrl: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp',
  heightMaxZoom: 12,
  imageryUrl: 'https://tiles.mapterhorn.com/imagery/{z}/{x}/{y}.webp',
  imageryMaxZoom: 13,
  attributionText: 'Sources',
  attributionUrl: '/sources.html',
};

export const PHYSICS_HZ = 120;
export const NET_SEND_HZ = 10;
