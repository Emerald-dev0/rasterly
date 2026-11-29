/** Virtual module aliased as `rasterly-motion` for React compositions. */
export const MOTION_BRIDGE_JS = `
import { useSyncExternalStore } from 'react';
function subscribe(cb) { return window.RasterlyMotion.onFrame(cb); }
function getSnapshot() { return window.RasterlyMotion.snapshot; }
export function useMotion() { return useSyncExternalStore(subscribe, getSnapshot); }
export function useFrame() { return useMotion().frame; }
export function useAudio() { return useMotion().audio; }
export function useLyrics() { return useMotion().lyrics; }
`;