/**
 * How each bot's planet looks (docs/STYLE.md, "Planets"). A bot stores only its avatar id; the
 * surface, the two colours and the hue its chat is tinted with all come from here.
 */
export type PlanetColor = 'sky' | 'oasis' | 'rose' | 'gold' | 'ember' | 'violet' | 'silver' | 'sulphur';

/** 0 land, sea and cloud; 1 cracked ice; 2 craters; 3 banded gas. Read by the shader. */
type Surface = 0 | 1 | 2 | 3;

export interface PlanetLook {
  /** Tints this bot's chat, and nothing else. */
  readonly hue: string;
  /** The darker and the lighter colour of the surface. */
  readonly deep: string;
  readonly light: string;
  readonly surface: Surface;
  readonly seed: number;
  readonly ring: boolean;
}

export const PLANET_LOOKS: Readonly<Record<PlanetColor, PlanetLook>> = Object.freeze({
  sky: { hue: '#8fc4ff', deep: '#6badff', light: '#edf7ff', surface: 1, seed: 3.1, ring: false },
  oasis: { hue: '#6fd6b0', deep: '#298570', light: '#b8f2c7', surface: 0, seed: 7.7, ring: false },
  rose: { hue: '#f59abb', deep: '#cc5c85', light: '#ffccd6', surface: 2, seed: 1.4, ring: false },
  gold: { hue: '#f3b26a', deep: '#bd6629', light: '#ffdb99', surface: 3, seed: 5.2, ring: true },
  ember: { hue: '#ff9b82', deep: '#a33b2a', light: '#ffb99a', surface: 0, seed: 12.6, ring: false },
  violet: { hue: '#b7a6ff', deep: '#6a55c9', light: '#ddd2ff', surface: 3, seed: 9.3, ring: false },
  silver: { hue: '#ccd3da', deep: '#7f8a96', light: '#e9eef2', surface: 2, seed: 15.8, ring: false },
  sulphur: { hue: '#d9dc7a', deep: '#9a8f2f', light: '#f5f3b4', surface: 1, seed: 19.4, ring: true },
});

/** Every planet, in the order new bots take them. */
export const PLANET_COLORS: readonly PlanetColor[] = Object.freeze([
  'sky', 'oasis', 'rose', 'gold', 'ember', 'violet', 'silver', 'sulphur',
]);

/** `--hue` outside a bot's own chat. */
export const NEUTRAL_HUE = '#c8ccd2';
