/* Lets any screen (card sheet, insight, notification) ask the app to start a round or open the Daily 3. */
import type { Focus, Mode, Speed } from '../core/types';

export interface RoundRequest { focus: Focus; cards?: string[]; speed?: Speed; size?: number; from?: number; to?: number; mode?: Mode; back?: 'daily' }

let handler: ((r: RoundRequest) => void) | null = null;
export const onRoundRequest = (fn: (r: RoundRequest) => void) => { handler = fn; };
export const startRoundFromOutside = (r: RoundRequest) => handler?.(r);

let dailyHandler: (() => void) | null = null;
export const onDailyRequest = (fn: () => void) => { dailyHandler = fn; };
export const openDailyFromOutside = () => dailyHandler?.();
