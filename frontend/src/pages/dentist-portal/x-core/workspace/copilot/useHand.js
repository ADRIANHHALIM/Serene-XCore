import { useSyncExternalStore } from 'react';
import { hand } from './hand.mjs';

/** One thing about the hand of the assistant, read again only when that changes. */
export default function useHand(pick) {
  return useSyncExternalStore(hand.subscribe, () => pick(hand.get()));
}
