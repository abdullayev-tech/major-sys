/* Lets any screen (card sheet, insight, notification) ask the app to start a round. */
import type { Focus, Mode, Speed } from '../core/types';

export interface RoundRequest { focus: Focus; cards?: string[]; speed?: Speed; size?: number; from?: number; to?: number; mode?: Mode }

let handler: ((r: RoundRequest) => void) | null = null;
export const onRoundRequest = (fn: (r: RoundRequest) => void) => { handler = fn; };
export const startRoundFromOutside = (r: RoundRequest) => handler?.(r);
