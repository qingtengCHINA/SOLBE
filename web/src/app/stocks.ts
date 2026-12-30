import type { Stock } from './store';

/** Strip colours from the SOLBE iOS app. */
const C: Record<string, string> = {
  kodak_portra_160: '#e6b852', kodak_portra_400: '#edab29', kodak_portra_800: '#e68f24', kodak_portra_800_push1: '#e68f24', kodak_portra_800_push2: '#e68f24',
  kodak_gold_200: '#f2ad1f', kodak_ultramax_400: '#eb7a24', kodak_ektar_100: '#db3d30', kodak_verita_200d: '#d96e3d', kodak_ektachrome_100: '#3d94e0', kodak_kodachrome_64: '#d13833',
  fujifilm_pro_400h: '#29ab70', fujifilm_c200: '#389e57', fujifilm_xtra_400: '#2e947a', fujifilm_velvia_100: '#8f54d6', fujifilm_provia_100f: '#2ea3a8',
  kodak_vision3_50d: '#c7473d', kodak_vision3_250d: '#c7473d', kodak_vision3_200t: '#b33347', kodak_vision3_500t: '#b33347', kodak_2383: '#b83d47', kodak_2393: '#b83d47', fujifilm_crystal_archive_typeii: '#339e75',
};
export const stripe = (s: Pick<Stock, 'stock'>) => C[s.stock] ?? '#c29e66';
export const stockName = (s: Pick<Stock, 'name'>): [brand: string, name: string] => { const [, b, n] = /^(Kodak|Fujifilm) (?:Professional )?(.*)$/.exec(s.name) ?? [null, '', s.name]; return [b, n]; };
