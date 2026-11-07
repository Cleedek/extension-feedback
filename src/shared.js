// Shared by the feedback form (index.js) and the page after removing an extension (bye.js).

export const EXTENSIONS = {
  'edge-trim': 'Edge Trim',
  'snap-translate': 'Snap Translate',
  'subtitle-overlay': 'Subtitle Overlay',
};
export const EMAIL = /^[^\s@<>,;:"]{1,64}@[^\s@<>,;:"]{1,189}\.[^\s@<>,;:".]{2,}$/;
export const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
