import type { BotAvatar } from '../bridge';

/**
 * How each bot's planet looks (docs/STYLE.md, "Planets"). A bot stores only its avatar id; the
 * surface, the two colours and the hue its chat is tinted with all come from here.
 */
export type PlanetColor = BotAvatar;

/** land, sea and cloud; cracked ice; rock with craters; banded gas. The number is the shader's. */
export const SURFACES = Object.freeze({ land: 0, ice: 1, rock: 2, gas: 3 } as const);

/** Season rewards a planet can wear: two redraw its surface, the third gives it two small moons. */
export type PlanetSkin = 'skin_dunes' | 'skin_sadu' | 'skin_moons';

export interface PlanetLook {
  /** Tints this bot's chat, and nothing else. */
  readonly hue: string;
  /** The darker and the lighter colour of the surface. */
  readonly deep: string;
  readonly light: string;
  readonly surface: keyof typeof SURFACES;
  readonly seed: number;
  readonly ring: boolean;
}

export const PLANET_LOOKS: Readonly<Record<PlanetColor, PlanetLook>> = Object.freeze({
  sky: { hue: '#8fc4ff', deep: '#6badff', light: '#edf7ff', surface: 'ice', seed: 3.1, ring: false },
  oasis: { hue: '#6fd6b0', deep: '#298570', light: '#b8f2c7', surface: 'land', seed: 7.7, ring: false },
  rose: { hue: '#f59abb', deep: '#cc5c85', light: '#ffccd6', surface: 'rock', seed: 1.4, ring: false },
  gold: { hue: '#f3b26a', deep: '#bd6629', light: '#ffdb99', surface: 'gas', seed: 5.2, ring: true },
  ember: { hue: '#ff9b82', deep: '#b8452f', light: '#ffc3a6', surface: 'land', seed: 12.6, ring: false },
  violet: { hue: '#b7a6ff', deep: '#6a55c9', light: '#ddd2ff', surface: 'gas', seed: 9.3, ring: false },
  silver: { hue: '#ccd3da', deep: '#7f8a96', light: '#e9eef2', surface: 'rock', seed: 15.8, ring: false },
  sulphur: { hue: '#d9dc7a', deep: '#aba038', light: '#f7f5c0', surface: 'ice', seed: 19.4, ring: false },
});

/** `--hue` outside a bot's own chat. */
export const NEUTRAL_HUE = '#c8ccd2';
